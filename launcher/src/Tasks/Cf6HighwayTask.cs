using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Text.RegularExpressions;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using CF7Launcher.Bus;

namespace CF7Launcher.Tasks
{
    /// <summary>
    /// Host authority seam for CF6 A07 Web Highway Chase ("cf6-highway").
    /// Owns exact session identity binding, panel-instance isolation, and the
    /// Host monotonic active-play clock fed into AS2 BookRunClock on finish.
    /// </summary>
    public sealed class Cf6HighwayTask : IDisposable
    {
        public const long MaxActivePlayMs = 3600000L;

        private sealed class Session
        {
            public JObject Data;
            public string Instance;
            public bool Prepared;
            public bool Retired;
            public bool Finishing;
            public bool DocumentInvalidated;
            public bool ActivityWanted;
            public bool ClockRunning;
            public long ClockStartMs;
            public long AccumulatedMs;
        }

        private sealed class Request
        {
            public Session Session;
            public string Operation;
            public string Reason;
        }

        private static readonly HashSet<string> Routes =
            new HashSet<string>(StringComparer.Ordinal) { "historical", "type61" };

        private static readonly string[] KeyFields =
            { "up", "down", "left", "right", "fire", "boost" };

        private readonly object _gate = new object();
        private readonly HashSet<string> _retired =
            new HashSet<string>(StringComparer.Ordinal);
        private readonly PanelPendingCallTracker<Request> _pending;
        private readonly Func<long> _clockMs;

        private Session _current;
        private Action<string> _post;
        private Action<Action> _invoke;
        private Action<string> _close;
        private bool _windowFocused = true;
        private bool _disposed;

        public Cf6HighwayTask(XmlSocketServer socket)
            : this(() => socket != null && socket.IsClientReady,
                text => socket != null && socket.TrySend(text))
        {
        }

        public Cf6HighwayTask(
            Func<bool> ready,
            Func<string, bool> send,
            int timeoutMs = 10000,
            Func<long> clockMs = null)
        {
            _clockMs = clockMs ?? DefaultClockMs;
            _pending = new PanelPendingCallTracker<Request>(
                ready, send, timeoutMs, Ended);
        }

        private static long DefaultClockMs()
        {
            return (long)(Stopwatch.GetTimestamp() * 1000.0 / Stopwatch.Frequency);
        }

        public void SetPostToWeb(
            Action<string> post,
            Action<Action> invoke,
            Action<string> close)
        {
            _post = post;
            _invoke = invoke;
            _close = close;
        }

        private static string Text(JToken t) =>
            t?.Type == JTokenType.String ? t.Value<string>() : null;

        private static bool Exact(JObject o, params string[] keys) =>
            o != null
            && o.Count == keys.Length
            && keys.All(k => o.Property(k, StringComparison.Ordinal) != null);

        private static bool CallId(JToken t)
        {
            if (t?.Type != JTokenType.Integer) return false;
            try
            {
                long n = t.Value<long>();
                return n >= 0 && n <= int.MaxValue;
            }
            catch
            {
                return false;
            }
        }

        private static bool Version(JToken t) =>
            t?.Type == JTokenType.Integer && t.ToString() == "1";

        private static bool Safe(string t) =>
            t != null && t.Length <= 160 && !t.Any(char.IsControl);

        private static bool ValidKeyCode(JToken t)
        {
            if (t?.Type != JTokenType.Integer) return false;
            try
            {
                long v = t.Value<long>();
                return v >= 8 && v <= 222;
            }
            catch
            {
                return false;
            }
        }

        private static bool ValidSeed(JToken t)
        {
            if (t?.Type != JTokenType.Integer) return false;
            try
            {
                t.Value<long>();
                return true;
            }
            catch
            {
                return false;
            }
        }

        private static string Key(JObject d) =>
            string.Join("\n", new[] { "sessionId", "slot", "sceneId", "routeId" }
                .Select(k => Text(d?[k]) ?? ""));

        private static bool Tuple(JObject a, JObject b) =>
            a != null && b != null
            && new[] { "sessionId", "slot", "sceneId", "routeId" }
                .All(k => Text(a[k]) == Text(b[k]));

        public static JObject BuildOpenData(string source, string json)
        {
            if (!string.Equals(source, "cf6_a07", StringComparison.Ordinal))
                return null;
            JObject d;
            try
            {
                d = JObject.Parse(json ?? "");
            }
            catch (JsonException)
            {
                return null;
            }
            if (!Exact(d, "v", "sessionId", "slot", "sceneId", "routeId", "seed", "keys"))
                return null;
            if (!Version(d["v"])) return null;
            string sessionId = Text(d["sessionId"]);
            string slot = Text(d["slot"]);
            string sceneId = Text(d["sceneId"]);
            string routeId = Text(d["routeId"]);
            if (!Regex.IsMatch(sessionId ?? "", "^cf6hw:[1-9][0-9]{0,14}$"))
                return null;
            if (string.IsNullOrEmpty(slot) || !Safe(slot)) return null;
            if (string.IsNullOrEmpty(sceneId) || !Safe(sceneId)) return null;
            if (!Routes.Contains(routeId ?? "")) return null;
            if (!ValidSeed(d["seed"])) return null;

            JObject keys = d["keys"] as JObject;
            if (!Exact(keys, KeyFields)) return null;
            for (int i = 0; i < KeyFields.Length; i++)
            {
                if (!ValidKeyCode(keys[KeyFields[i]])) return null;
            }
            return d;
        }

        public bool Reserve(JObject data)
        {
            if (data == null) return false;
            lock (_gate)
            {
                if (_disposed || !_pending.IsReady() || _retired.Count >= 4096
                    || _retired.Contains(Key(data))
                    || (_current != null && !_current.Retired))
                {
                    return false;
                }
                _current = new Session
                {
                    Data = (JObject)data.DeepClone()
                };
                return true;
            }
        }

        public bool CanOpen(string json)
        {
            JObject d;
            try
            {
                d = JObject.Parse(json ?? "");
            }
            catch
            {
                return false;
            }
            lock (_gate)
            {
                return _current != null
                    && !_current.Retired
                    && !_current.DocumentInvalidated
                    && Tuple(d, _current.Data)
                    && Version(d["v"])
                    && !_retired.Contains(Key(d));
            }
        }

        public bool Bind(string instance, string json)
        {
            lock (_gate)
            {
                if (!CanOpen(json) || !Safe(instance) || string.IsNullOrEmpty(instance))
                    return false;
                if (_current.Instance != null && _current.Instance != instance)
                    return false;
                _current.Instance = instance;
                return true;
            }
        }

        public void RejectOpen(JObject data)
        {
            lock (_gate)
            {
                if (_current != null && Tuple(_current.Data, data))
                {
                    StopClockLocked(_current);
                    _current.Retired = true;
                    _retired.Add(Key(data));
                }
            }
        }

        public void OnWindowFocusChanged(bool focused)
        {
            lock (_gate)
            {
                _windowFocused = focused;
                if (_current != null) SyncClockLocked(_current);
            }
        }

        public void HandleWebRequest(string cmd, JObject msg)
        {
            lock (_gate)
            {
                Session s = _current;
                JObject d = msg?["payload"] as JObject;
                if (_disposed || s == null || s.Retired || s.DocumentInvalidated
                    || Text(msg?["panel"]) != "cf6-highway"
                    || Text(msg?["domain"]) != "cf6-highway"
                    || Text(msg?["panelInstanceId"]) != s.Instance
                    || d == null || !Version(d["v"]) || !Tuple(d, s.Data))
                {
                    return;
                }

                if (cmd == "activity")
                {
                    if (!Exact(d, "v", "sessionId", "slot", "sceneId", "routeId", "active")
                        || d["active"]?.Type != JTokenType.Boolean)
                    {
                        return;
                    }
                    s.ActivityWanted = d.Value<bool>("active");
                    SyncClockLocked(s);
                    return;
                }

                if (!Exact(d, "v", "sessionId", "slot", "sceneId", "routeId"))
                    return;

                bool isPrepared = cmd == "prepared";
                bool isTerminal = cmd == "complete" || cmd == "skip"
                    || cmd == "retreat" || cmd == "failed";
                if (!isPrepared && !isTerminal) return;
                if (s.Finishing) return;

                string call = Text(msg["callId"]);
                if (!Safe(call) || string.IsNullOrEmpty(call)
                    || _pending.IsKnownWebCallId(call))
                {
                    return;
                }

                if (isTerminal)
                {
                    s.ActivityWanted = false;
                    StopClockLocked(s);
                }

                SendLocked(
                    s,
                    isPrepared ? "prepared" : "finish",
                    cmd,
                    call,
                    isTerminal ? ReadClampedActivePlayMsLocked(s) : 0L);
            }
        }

        public void HandleFlashResponse(JObject m, Action<string> respond)
        {
            m = m?["payload"] as JObject ?? m;
            lock (_gate)
            {
                if (!Version(m?["v"]) || !CallId(m?["callId"]))
                {
                    respond?.Invoke(null);
                    return;
                }

                if (m.Value<int>("callId") == 0)
                {
                    if (Text(m["operation"]) == "finish"
                        && m["success"]?.Type == JTokenType.Boolean
                        && m.Value<bool>("success")
                        && Text(m["phase"]) == "expired"
                        && Safe(Text(m["sessionId"]))
                        && Safe(Text(m["slot"]))
                        && Safe(Text(m["sceneId"]))
                        && Safe(Text(m["routeId"])))
                    {
                        if (_current != null && Tuple(_current.Data, m)
                            && !string.IsNullOrEmpty(Text(m["panelInstanceId"]))
                            && Text(m["panelInstanceId"]) != _current.Instance)
                        {
                            respond?.Invoke(null);
                            return;
                        }
                        _retired.Add(Key(m));
                        if (_current != null && Tuple(_current.Data, m))
                        {
                            RetireLocked(_current);
                        }
                    }
                    respond?.Invoke(null);
                    return;
                }

                PanelPendingCall<Request> c;
                if (!_pending.TryComplete(m.Value<int>("callId"), out c))
                {
                    respond?.Invoke(null);
                    return;
                }

                Session s = c.Context.Session;
                bool valid = Tuple(m, s.Data)
                    && Text(m["panelInstanceId"]) == (s.Instance ?? "")
                    && Text(m["operation"]) == c.Context.Operation
                    && m["success"]?.Type == JTokenType.Boolean
                    && m["phase"]?.Type == JTokenType.String
                    && m["error"]?.Type == JTokenType.String;
                string phase = Text(m["phase"]);
                bool terminal = valid && m.Value<bool>("success")
                    && c.Context.Operation == "finish"
                    && (phase == "finished" || phase == "retreated" || phase == "expired");
                bool preparedOk = valid && m.Value<bool>("success")
                    && c.Context.Operation == "prepared"
                    && phase == "playing";

                if (!s.Retired && ReferenceEquals(_current, s))
                {
                    if (terminal)
                    {
                        RetireLocked(s);
                    }
                    else if (!s.DocumentInvalidated)
                    {
                        if (preparedOk)
                        {
                            s.Prepared = true;
                            SyncClockLocked(s);
                        }
                        if (c.Context.Operation == "finish")
                            s.Finishing = false;

                        Post(new JObject
                        {
                            ["type"] = "panel_resp",
                            ["panel"] = "cf6-highway",
                            ["domain"] = "cf6-highway",
                            ["panelInstanceId"] = s.Instance,
                            ["sessionId"] = s.Data["sessionId"],
                            ["callId"] = c.WebCallId,
                            ["cmd"] = c.Context.Reason,
                            ["success"] = preparedOk,
                            ["error"] = valid ? Text(m["error"]) : "malformed_response"
                        });
                    }
                }
            }
            respond?.Invoke(null);
        }

        public void OnDocumentInvalidated()
        {
            lock (_gate)
            {
                Session s = _current;
                if (_disposed || s == null || s.Retired || s.Instance == null
                    || s.DocumentInvalidated)
                {
                    return;
                }
                s.DocumentInvalidated = true;
                s.ActivityWanted = false;
                StopClockLocked(s);
                SendLocked(
                    s,
                    "finish",
                    "failed",
                    "document-lost-" + Guid.NewGuid().ToString("N"),
                    ReadClampedActivePlayMsLocked(s));
            }
        }

        public void OnHostClosed(string instance)
        {
            lock (_gate)
            {
                if (_current == null || _current.Instance != instance || _current.Retired)
                    return;
                Session s = _current;
                s.ActivityWanted = false;
                StopClockLocked(s);
                SendLocked(
                    s,
                    "finish",
                    "closed",
                    "host-close-" + Guid.NewGuid().ToString("N"),
                    ReadClampedActivePlayMsLocked(s));
                s.Retired = true;
                _retired.Add(Key(s.Data));
            }
        }

        public void OnDisconnected()
        {
            lock (_gate)
            {
                if (_current != null && !_current.Retired)
                    RetireLocked(_current);
                _pending.Clear();
            }
        }

        internal long GetAccumulatedActivePlayMsForTests()
        {
            lock (_gate)
            {
                if (_current == null) return 0L;
                long total = _current.AccumulatedMs;
                if (_current.ClockRunning)
                {
                    long delta = _clockMs() - _current.ClockStartMs;
                    if (delta > 0) total += delta;
                }
                return Math.Max(0L, Math.Min(MaxActivePlayMs, total));
            }
        }

        private void SyncClockLocked(Session s)
        {
            bool shouldRun = !_disposed
                && s != null
                && !s.Retired
                && !s.Finishing
                && !s.DocumentInvalidated
                && s.Instance != null
                && s.ActivityWanted
                && _windowFocused;
            if (shouldRun && !s.ClockRunning)
            {
                s.ClockStartMs = _clockMs();
                s.ClockRunning = true;
            }
            else if (!shouldRun && s != null && s.ClockRunning)
            {
                StopClockLocked(s);
            }
        }

        private void StopClockLocked(Session s)
        {
            if (s == null || !s.ClockRunning) return;
            long delta = _clockMs() - s.ClockStartMs;
            if (delta > 0) s.AccumulatedMs += delta;
            if (s.AccumulatedMs > MaxActivePlayMs) s.AccumulatedMs = MaxActivePlayMs;
            s.ClockRunning = false;
        }

        private long ReadClampedActivePlayMsLocked(Session s)
        {
            StopClockLocked(s);
            if (s == null || s.AccumulatedMs <= 0) return 0L;
            return s.AccumulatedMs > MaxActivePlayMs ? MaxActivePlayMs : s.AccumulatedMs;
        }

        private void SendLocked(
            Session s,
            string operation,
            string reason,
            string webCall,
            long activePlayMs)
        {
            int fid;
            var request = new Request
            {
                Session = s,
                Operation = operation,
                Reason = reason
            };
            if (!_pending.TryBegin(webCall, request, out fid)) return;
            if (operation == "finish") s.Finishing = true;

            var m = new JObject
            {
                ["task"] = "cmd",
                ["action"] = operation == "prepared"
                    ? "cf6HighwayPrepared"
                    : "cf6HighwayFinish",
                ["callId"] = fid,
                ["v"] = 1,
                ["sessionId"] = s.Data["sessionId"],
                ["slot"] = s.Data["slot"],
                ["sceneId"] = s.Data["sceneId"],
                ["routeId"] = s.Data["routeId"],
                ["panelInstanceId"] = s.Instance ?? ""
            };
            if (operation == "finish")
            {
                m["reason"] = reason;
                m["activePlayMs"] = activePlayMs;
            }
            _pending.Send(fid, m.ToString(Formatting.None) + "\0");
        }

        private void RetireLocked(Session s)
        {
            s.ActivityWanted = false;
            StopClockLocked(s);
            s.Retired = true;
            _retired.Add(Key(s.Data));
            string instance = s.Instance;
            if (instance != null)
            {
                Dispatch(() => _close?.Invoke(instance));
            }
        }

        private void Ended(PanelPendingCall<Request> c, PanelPendingCallEndReason r)
        {
            lock (_gate)
            {
                Session s = c.Context.Session;
                if (s.Retired || !ReferenceEquals(_current, s)
                    || r == PanelPendingCallEndReason.Cleared)
                {
                    return;
                }
                if (c.Context.Operation == "finish") s.Finishing = false;
                Post(new JObject
                {
                    ["type"] = "panel_resp",
                    ["panel"] = "cf6-highway",
                    ["domain"] = "cf6-highway",
                    ["panelInstanceId"] = s.Instance,
                    ["sessionId"] = s.Data["sessionId"],
                    ["callId"] = c.WebCallId,
                    ["cmd"] = c.Context.Reason,
                    ["success"] = false,
                    ["error"] = r == PanelPendingCallEndReason.Timeout
                        ? "timeout"
                        : "disconnected"
                });
            }
        }

        private void Dispatch(Action a)
        {
            if (_invoke != null) _invoke(a);
            else a();
        }

        private void Post(JObject m)
        {
            string json = m.ToString(Formatting.None);
            Dispatch(() =>
            {
                if (!_disposed) _post?.Invoke(json);
            });
        }

        public void Dispose()
        {
            lock (_gate)
            {
                _disposed = true;
                if (_current != null) StopClockLocked(_current);
                _pending.Dispose();
            }
        }
    }
}
