using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Text;
using System.Threading;

namespace CF7Launcher.Guardian
{
    /// <summary>
    /// 轻量级异步 JSONL 性能追踪器（兼容 logs/perf-latest.jsonl 镜像 + 主 Profile v2 流）。
    /// 高频路径使用无锁原子 Counter() 并在生命周期边界 FlushCounters()，所有写盘操作全部异步交给
    /// CF7PerfWriter 后台线程，热路径绝不触盘。
    /// </summary>
    public static class PerfTrace
    {
        private const int StateInactive = 0;
        private const int StateActive = 1;
        private const int StateClosing = 2;

        private sealed class CounterSlot
        {
            public long Value;
        }

        private static readonly string[] PreRegisteredCounters =
        {
            "socket.fastlane.F",
            "socket.fastlane.R",
            "socket.fastlane.S",
            "socket.fastlane.S2_rejected",
            "socket.fastlane.B",
            "socket.fastlane.N",
            "socket.fastlane.W",
            "socket.fastlane.T",
            "socket.fastlane.T_rejected",
            "socket.fastlane.U",
            "socket.fastlane.V",
            "socket.fastlane.D",
            "socket.frame_ui",
            "socket.json",
            "socket.json.oversize_native_dialogue",
            "nativeHud.paintWidget",
            "nativeHud.animTick",
            "nativeHud.uiLegacy",
            "nativeHud.uiPacket",
            "nativeHud.uiChangedKeys",
            "nativeHud.dispatchUi",
            "nativeHud.dispatchLegacy",
            "webOverlay.controllerBoundsSync",
            "webOverlay.panelViewportRepair"
        };

        private static readonly object _initLock = new object();
        private static readonly ConcurrentDictionary<string, CounterSlot> _counters = CreateInitializedCounters();
        private static long _startTimestamp = Stopwatch.GetTimestamp();
        private static int _writerState = StateInactive;
        private static long _traceEpoch;
        private static string _tracePath;
        private static string _projectRoot;
        private static volatile bool _panelTimingEnabled = ComputePanelTimingEnabled();

        public static bool PanelTimingEnabled => _panelTimingEnabled;

        public static string TracePath => _tracePath;

        internal static void RefreshEnvFlagsForTests()
        {
            _panelTimingEnabled = ComputePanelTimingEnabled();
        }

        private static bool ComputePanelTimingEnabled()
        {
            return string.Equals(Environment.GetEnvironmentVariable("CF7_PANEL_TIMING"), "1", StringComparison.Ordinal)
                || ProfileSession.IsDeepProfileRequested;
        }

        private static ConcurrentDictionary<string, CounterSlot> CreateInitializedCounters()
        {
            var dict = new ConcurrentDictionary<string, CounterSlot>(StringComparer.Ordinal);
            PreRegisterHotCounters(dict);
            return dict;
        }

        private static void PreRegisterHotCounters(ConcurrentDictionary<string, CounterSlot> dict)
        {
            for (int i = 0; i < PreRegisteredCounters.Length; i++)
            {
                dict.TryAdd(PreRegisteredCounters[i], new CounterSlot());
            }
        }

        public static void SetProcessStart(long timestamp)
        {
            if (timestamp > 0)
                Interlocked.Exchange(ref _startTimestamp, timestamp);
        }

        public static void Init(string projectRoot)
        {
            if (string.IsNullOrEmpty(projectRoot))
                return;

            lock (_initLock)
            {
                if (Volatile.Read(ref _writerState) != StateInactive)
                    return;

                PreRegisterHotCounters(_counters);
                FileStream fs = null;
                StreamWriter writer = null;
                try
                {
                    // A-002: 严禁穿越重解析点创建或覆写 perf-latest.jsonl
                    string trustedRoot = Path.TrimEndingDirectorySeparator(Path.GetFullPath(projectRoot));
                    string logDir = Path.Combine(trustedRoot, "logs");
                    if (!PathGuard.IsSafeNonReparsePathAllowMissingLeaf(logDir, trustedRoot))
                        throw new IOException("perf_trace_unsafe_path");

                    Directory.CreateDirectory(logDir);
                    if (!PathGuard.IsSafeNonReparseUnderRoot(logDir, trustedRoot))
                        throw new IOException("perf_trace_unsafe_path");

                    string candidateTracePath = Path.Combine(logDir, "perf-latest.jsonl");
                    if (!PathGuard.IsSafeNonReparsePathAllowMissingLeaf(candidateTracePath, trustedRoot))
                        throw new IOException("perf_trace_unsafe_path");

                    _projectRoot = trustedRoot;
                    _tracePath = candidateTracePath;
                    fs = new FileStream(_tracePath, FileMode.Create, FileAccess.Write, FileShare.Read);
                    writer = new StreamWriter(fs, new UTF8Encoding(false))
                    {
                        AutoFlush = false,
                        NewLine = "\n"
                    };
                    fs = null;

                    long epoch = DiagnosticsShutdown.EnsureLifecycleActive();
                    long nowQpc = Stopwatch.GetTimestamp();
                    int tid = Thread.CurrentThread.ManagedThreadId;
                    string startLine = FormatLegacyLine(
                        "session", "start", null, 0.0, detailIsJson: false,
                        DateTime.Now, nowQpc, tid, includeRunId: true);

                    if (!LogManager.AttachPerfTraceStream(epoch, writer, startLine))
                        throw new IOException("perf_trace_epoch_superseded");
                    writer = null;

                    Volatile.Write(ref _traceEpoch, epoch);
                    Volatile.Write(ref _writerState, StateActive);
                    LogManager.Log("[PerfTrace] writing " + ProfileSession.RedactPath(_tracePath, _projectRoot));
                }
                catch (Exception ex)
                {
                    try { writer?.Close(); } catch { }
                    try { fs?.Close(); } catch { }
                    Volatile.Write(ref _traceEpoch, 0);
                    Volatile.Write(ref _writerState, StateInactive);
                    LogManager.Log("[PerfTrace] init failed: " + ex.Message);
                }
            }
        }

        public static IDisposable Scope(string name)
        {
            return new PerfScope(name, detail: null, tier: 1);
        }

        public static IDisposable PanelScope(string name, string detail = null)
        {
            return _panelTimingEnabled ? new PerfScope(name, detail, tier: 3) : null;
        }

        public static void Mark(string name)
        {
            Mark(name, null);
        }

        public static void Mark(string name, string detail)
        {
            if (Volatile.Read(ref _writerState) != StateActive) return;
            long epoch = Volatile.Read(ref _traceEpoch);
            if (epoch == 0) return;

            long nowQpc = Stopwatch.GetTimestamp();
            int tid = Thread.CurrentThread.ManagedThreadId;
            DateTime localNow = DateTime.Now;
            DateTime utcNow = DateTime.UtcNow;
            string safeDetail = ProfileSession.RedactDetail(detail, _projectRoot, 512);

            string legacyLine = FormatLegacyLine(
                "mark", name, safeDetail, 0.0, detailIsJson: false,
                localNow, nowQpc, tid, includeRunId: false);
            LogManager.EnqueuePerfTraceMark(epoch, name, safeDetail, tier: 1, nowQpc, tid, utcNow, legacyLine);
        }

        public static void Duration(string name, long startTimestamp)
        {
            Duration(name, startTimestamp, null);
        }

        public static void Duration(string name, long startTimestamp, string detail)
        {
            DurationCore(name, startTimestamp, detail, tier: 1);
        }

        private static void DurationCore(string name, long startTimestamp, string detail, int tier)
        {
            if (Volatile.Read(ref _writerState) != StateActive) return;
            long epoch = Volatile.Read(ref _traceEpoch);
            if (epoch == 0) return;

            long nowQpc = Stopwatch.GetTimestamp();
            double durationMs = ElapsedBetweenMs(startTimestamp, nowQpc);
            int tid = Thread.CurrentThread.ManagedThreadId;
            DateTime localNow = DateTime.Now;
            DateTime utcNow = DateTime.UtcNow;
            string safeDetail = ProfileSession.RedactDetail(detail, _projectRoot, 512);

            string legacyLine = FormatLegacyLine(
                "duration", name, safeDetail, durationMs, detailIsJson: false,
                localNow, nowQpc, tid, includeRunId: false);
            LogManager.EnqueuePerfTraceSpan(epoch, name, durationMs, safeDetail, tier, nowQpc, tid, utcNow, legacyLine);
        }

        public static void Counter(string name)
        {
            Counter(name, 1);
        }

        public static void Counter(string name, long delta)
        {
            if (string.IsNullOrEmpty(name)) return;
            if (!_counters.TryGetValue(name, out CounterSlot slot))
                slot = _counters.GetOrAdd(name, static _ => new CounterSlot());
            Interlocked.Add(ref slot.Value, delta);
        }

        internal static long ReadCounterForTests(string name)
        {
            if (string.IsNullOrEmpty(name)) return 0;
            return _counters.TryGetValue(name, out CounterSlot slot) ? Volatile.Read(ref slot.Value) : 0;
        }

        internal static void ResetCountersForTests()
        {
            foreach (KeyValuePair<string, CounterSlot> kv in _counters)
                Interlocked.Exchange(ref kv.Value.Value, 0);
        }

        public static void FlushCounters(string reason)
        {
            if (Volatile.Read(ref _writerState) != StateActive) return;
            long epoch = Volatile.Read(ref _traceEpoch);
            if (epoch == 0) return;

            KeyValuePair<string, long>[] snapshot = SnapshotNonZeroCounters();
            string normalizedReason = reason ?? "unspecified";
            long nowQpc = Stopwatch.GetTimestamp();
            int tid = Thread.CurrentThread.ManagedThreadId;
            DateTime localNow = DateTime.Now;
            DateTime utcNow = DateTime.UtcNow;

            string legacyLine = BuildLegacyCountersLine(normalizedReason, snapshot, localNow, nowQpc, tid);
            if (snapshot.Length > 0 || LogManager.PerfDroppedEvents > 0)
            {
                LogManager.EnqueuePerfTraceCounters(epoch, normalizedReason, snapshot, nowQpc, tid, utcNow, legacyLine);
            }
        }

        /// <summary>
        /// 由 DiagnosticsShutdown 在关闭通道前调用（A-005 + A-011）：
        /// 仅在 PerfTrace 属于 closingEpoch 且处于 Active 时，通过专用终态槽位递交末次计数与 session/end。
        /// </summary>
        internal static void EnqueueShutdownItems(long closingEpoch)
        {
            lock (_initLock)
            {
                if (Volatile.Read(ref _traceEpoch) != closingEpoch)
                    return;
                if (Interlocked.CompareExchange(ref _writerState, StateClosing, StateActive) != StateActive)
                    return;
            }

            KeyValuePair<string, long>[] snapshot = SnapshotNonZeroCounters();
            long nowQpc = Stopwatch.GetTimestamp();
            int tid = Thread.CurrentThread.ManagedThreadId;
            DateTime localNow = DateTime.Now;
            DateTime utcNow = DateTime.UtcNow;

            string legacyCountersLine = BuildLegacyCountersLine("shutdown", snapshot, localNow, nowQpc, tid);
            string endLine = FormatLegacyLine(
                "session", "end", null, 0.0, detailIsJson: false,
                localNow, nowQpc, tid, includeRunId: true);

            LogManager.SetTerminalPerfTraceItems(
                closingEpoch, "shutdown", snapshot, legacyCountersLine, endLine, nowQpc, tid, utcNow);
        }

        internal static void MarkShutdownComplete(long closingEpoch, bool drainedCleanly)
        {
            lock (_initLock)
            {
                // A-005: 仅允许归属同一 epoch 的收尾复位 PerfTrace，严禁旧收尾擦掉并发启动的新 epoch
                if (Volatile.Read(ref _traceEpoch) != closingEpoch)
                    return;
                Volatile.Write(ref _traceEpoch, 0);
                if (Interlocked.Exchange(ref _writerState, StateInactive) != StateInactive)
                {
                    foreach (KeyValuePair<string, CounterSlot> kv in _counters)
                        Interlocked.Exchange(ref kv.Value.Value, 0);
                }
            }
        }

        public static void Shutdown()
        {
            long deadlineQpc = DiagnosticsShutdown.ComputeDeadlineQpc(1000);
            DiagnosticsShutdown.CompleteIfPending(deadlineQpc);
        }

        private static string BuildLegacyCountersLine(
            string normalizedReason,
            KeyValuePair<string, long>[] snapshot,
            DateTime localNow,
            long nowQpc,
            int tid)
        {
            if (snapshot == null || snapshot.Length == 0)
                return null;

            StringBuilder detail = new StringBuilder(64 + snapshot.Length * 32);
            detail.Append("{\"reason\":\"");
            detail.Append(JsonEscape(normalizedReason));
            detail.Append("\",\"counters\":{");
            for (int i = 0; i < snapshot.Length; i++)
            {
                if (i > 0) detail.Append(',');
                detail.Append('"');
                detail.Append(JsonEscape(snapshot[i].Key));
                detail.Append("\":");
                detail.Append(snapshot[i].Value.ToString(CultureInfo.InvariantCulture));
            }
            detail.Append("}}");
            return FormatLegacyLine(
                "counters", "snapshot", detail.ToString(), 0.0, detailIsJson: true,
                localNow, nowQpc, tid, includeRunId: false);
        }

        private static KeyValuePair<string, long>[] SnapshotNonZeroCounters()
        {
            var list = new List<KeyValuePair<string, long>>();
            foreach (KeyValuePair<string, CounterSlot> kv in _counters)
            {
                long val = Volatile.Read(ref kv.Value.Value);
                if (val != 0)
                    list.Add(new KeyValuePair<string, long>(kv.Key, val));
            }
            return list.Count == 0 ? Array.Empty<KeyValuePair<string, long>>() : list.ToArray();
        }

        private static double ElapsedBetweenMs(long startTimestamp, long endTimestamp)
        {
            double ms = (endTimestamp - startTimestamp) * 1000.0 / Stopwatch.Frequency;
            return ms > 0.0 ? ms : 0.0;
        }

        private static double SinceStartMs(long nowQpc)
        {
            long start = Volatile.Read(ref _startTimestamp);
            double ms = (nowQpc - start) * 1000.0 / Stopwatch.Frequency;
            return ms > 0.0 ? ms : 0.0;
        }

        private static string FormatLegacyLine(
            string kind,
            string name,
            string detail,
            double durationMs,
            bool detailIsJson,
            DateTime localNow,
            long nowQpc,
            int tid,
            bool includeRunId)
        {
            StringBuilder sb = new StringBuilder(256);
            sb.Append("{\"ts\":\"");
            sb.Append(localNow.ToString("O", CultureInfo.InvariantCulture));
            sb.Append("\",\"t_ms\":");
            sb.Append(SinceStartMs(nowQpc).ToString("0.###", CultureInfo.InvariantCulture));
            sb.Append(",\"thread\":");
            sb.Append(tid.ToString(CultureInfo.InvariantCulture));
            sb.Append(",\"kind\":\"");
            sb.Append(JsonEscape(kind ?? ""));
            sb.Append("\",\"name\":\"");
            sb.Append(JsonEscape(name ?? ""));
            sb.Append('"');
            if (includeRunId)
            {
                sb.Append(",\"runId\":\"");
                sb.Append(JsonEscape(ProfileSession.RunId));
                sb.Append('"');
            }
            if (durationMs > 0)
            {
                sb.Append(",\"duration_ms\":");
                sb.Append(durationMs.ToString("0.###", CultureInfo.InvariantCulture));
            }
            if (!string.IsNullOrEmpty(detail))
            {
                sb.Append(",\"detail\":");
                if (detailIsJson)
                {
                    sb.Append(detail);
                }
                else
                {
                    sb.Append('"');
                    sb.Append(JsonEscape(detail));
                    sb.Append('"');
                }
            }
            sb.Append('}');
            return sb.ToString();
        }

        private static string JsonEscape(string value)
        {
            if (string.IsNullOrEmpty(value))
                return "";
            StringBuilder sb = new StringBuilder(value.Length + 8);
            for (int i = 0; i < value.Length; i++)
            {
                char c = value[i];
                switch (c)
                {
                    case '\\': sb.Append("\\\\"); break;
                    case '"': sb.Append("\\\""); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\t': sb.Append("\\t"); break;
                    default:
                        if (c < 32)
                            sb.Append("\\u" + ((int)c).ToString("x4", CultureInfo.InvariantCulture));
                        else
                            sb.Append(c);
                        break;
                }
            }
            return sb.ToString();
        }

        private sealed class PerfScope : IDisposable
        {
            private readonly string _name;
            private readonly string _detail;
            private readonly int _tier;
            private readonly long _start;
            private bool _disposed;

            public PerfScope(string name, string detail = null, int tier = 1)
            {
                _name = name ?? "scope";
                _detail = detail;
                _tier = tier;
                _start = Stopwatch.GetTimestamp();
            }

            public void Dispose()
            {
                if (_disposed) return;
                _disposed = true;
                DurationCore(_name, _start, _detail, _tier);
            }
        }
    }
}
