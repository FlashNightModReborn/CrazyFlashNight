using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Threading.Channels;
using System.Windows.Forms;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Guardian
{
    internal readonly record struct PerfDropCountsSnapshot(
        long NormalOverflow,
        long PriorityOverflow,
        long ClosingDropped,
        long SerializeFailed)
    {
        internal long Total => NormalOverflow + PriorityOverflow + ClosingDropped + SerializeFailed;

        internal JObject ToJson()
        {
            return new JObject
            {
                ["normalOverflow"] = NormalOverflow,
                ["priorityOverflow"] = PriorityOverflow,
                ["closingDropped"] = ClosingDropped,
                ["serializeFailed"] = SerializeFailed
            };
        }
    }

    /// <summary>
    /// 全局日志管理器：WinForms TextBox、launcher.log 与独立低频 perf session JSONL (v2)。
    /// 会话文件随 InitFileLog/Shutdown 创建和关闭，每个会话独占独立 PerfSessionState（含独立 FileLock/QueueLock），
    /// 异步 v2 诊断事件与 PerfTrace 镜像由单一有界后台线程 CF7PerfWriter 串行落盘。
    ///
    /// 线程安全：跨线程调用自动 Invoke 到 UI 线程（TextBox 部分）。
    /// 文件写入使用独立锁，不阻塞 UI。
    /// </summary>
    public static partial class LogManager
    {
        internal const long DefaultMaxPerfSessionFileBytes = 12L * 1024 * 1024; // 12 MiB (12,582,912 B)
        internal const long DefaultMaxPerfSessionDirBytes = 32L * 1024 * 1024;  // 32 MiB
        internal const int DefaultMaxPerfSessionFiles = 10;
        private const long TerminalHeadroomBytes = 4096; // 4 KiB 预留给 session_truncated + session_end
        private const int NormalChannelCapacity = 1024;
        private const int PriorityChannelCapacity = 64;

        private static readonly UTF8Encoding Utf8NoBom = new UTF8Encoding(false);

        private static TextBox _logBox;
        private static Form _form;
        private static readonly object _uiLock = new object();

        // 普通游戏日志（独立锁，绝不等待诊断写盘）
        private static StreamWriter _fileWriter;
        private static readonly object _fileLock = new object();
        private static string _logFilePath;

        // 轻量控制锁（绝不在持有期间执行磁盘 IO、Log() 或 WaitDone()）
        private static readonly object _sessionControlLock = new object();
        private static long _nextSessionGeneration;
        private static PerfSessionState _currentSession;
        private static PerfWriterRunner _activeRunner;
        private static bool _perfSessionLifecycleActive;
        private static long _perfSessionLifecycleEpoch;
        private static string _lastPerfSessionLogPath;
        private static PerfDropCountsSnapshot _lastCompletedDrops;

        private static Func<DateTime> _perfUtcNow = () => DateTime.UtcNow;
        private static Func<double> _perfNowMs =
            () => Stopwatch.GetTimestamp() * 1000.0 / Stopwatch.Frequency;

        internal static Action PerfSessionWriteFailureForTests;
        internal static long MaxPerfSessionFileBytesForTests = DefaultMaxPerfSessionFileBytes;
        internal static long MaxPerfSessionDirBytesForTests = DefaultMaxPerfSessionDirBytes;
        internal static int MaxPerfSessionFilesForTests = DefaultMaxPerfSessionFiles;
        internal static long LastRetentionOvershootBytes { get; private set; }

        internal static string ProfileRunId => ProfileSession.RunId;

        internal static bool IsPerfFileLockHeldByCurrentThreadForTests()
        {
            PerfSessionState s = Volatile.Read(ref _currentSession);
            return s != null && Monitor.IsEntered(s.FileLock);
        }

        private static PerfDropCountsSnapshot ReadLastCompletedDrops()
        {
            lock (_sessionControlLock) return _lastCompletedDrops;
        }

        internal static long PerfDroppedEvents
        {
            get
            {
                PerfWriterRunner runner = Volatile.Read(ref _activeRunner);
                return runner != null ? runner.SnapshotDrops().Total : ReadLastCompletedDrops().Total;
            }
        }

        internal static PerfDropCountsSnapshot GetPerfDropCounts()
        {
            PerfWriterRunner runner = Volatile.Read(ref _activeRunner);
            return runner != null ? runner.SnapshotDrops() : ReadLastCompletedDrops();
        }

        internal static long CurrentPerfSessionGeneration
        {
            get
            {
                PerfSessionState s = Volatile.Read(ref _currentSession);
                return (s != null && s.Active && !s.Abandoned) ? s.Generation : 0;
            }
        }

        /// <summary>
        /// 按会话世代隔离的独立状态容器（A-004 + A-005 + A-006）：
        /// 拥有独立 FileLock/QueueLock/Writer/计数器；超时放弃时原子解绑，
        /// 不会阻塞后续新会话重启，也不会让旧线程跨会话污染新文件。
        /// </summary>
        private sealed class PerfSessionState
        {
            internal readonly long Generation;
            internal readonly long LifecycleEpoch;
            internal readonly string SessionId;
            internal readonly string LogPath;
            internal readonly object FileLock = new object();
            internal readonly object QueueLock = new object();
            internal readonly Queue<QueuedPerfSessionEvent> QueuedEvents = new Queue<QueuedPerfSessionEvent>();
            internal readonly double StartedMs;

            internal StreamWriter Writer;
            internal long SampleSequence;
            internal long WriteSeq;
            internal long BytesWritten;
            internal string TrustedRoot;
            internal int RollCount;
            internal long NextRollAttemptMs;
            internal bool Capped;
            internal long CappedDrops;
            internal volatile bool Active;
            internal volatile bool Abandoned;
            internal bool FailureReported;
            internal string FailureReason;

            internal PerfSessionState(long generation, long lifecycleEpoch, string sessionId, string logPath, StreamWriter writer, double startedMs)
            {
                Generation = generation;
                LifecycleEpoch = lifecycleEpoch;
                SessionId = sessionId;
                LogPath = logPath;
                Writer = writer;
                StartedMs = startedMs;
                Active = writer != null;
            }

            internal string DisableLocked(string reason)
            {
                Active = false;
                FailureReason = reason ?? "unknown";
                StreamWriter w = Writer;
                Writer = null;
                if (w != null)
                {
                    try { w.Close(); } catch { }
                }
                lock (QueueLock)
                {
                    QueuedEvents.Clear();
                }
                if (!FailureReported && FailureReason != null)
                {
                    FailureReported = true;
                    return FailureReason;
                }
                return null;
            }
        }

        private readonly record struct QueuedPerfSessionEvent(
            bool IsPresented,
            DateTime Utc,
            double ElapsedMs,
            long QpcTicks,
            int Tid,
            long Command,
            int Scene,
            RenderSelection Selection,
            int SourceWidth,
            int SourceHeight,
            string Reason)
        {
            internal static QueuedPerfSessionEvent ForRequest(DateTime utc, double elapsedMs,
                long qpcTicks, int tid, long command, int scene, RenderSelection target, string reason)
            {
                return new QueuedPerfSessionEvent(false, utc, elapsedMs, qpcTicks, tid, command, scene,
                    target, 0, 0, reason);
            }

            internal static QueuedPerfSessionEvent ForPresented(DateTime utc, double elapsedMs,
                long qpcTicks, int tid, long command, RenderSelection actual, System.Drawing.Size source, string reason)
            {
                return new QueuedPerfSessionEvent(true, utc, elapsedMs, qpcTicks, tid, command, 0,
                    actual, source.Width, source.Height, reason);
            }

            internal JObject ToJsonObject()
            {
                var item = CreatePerfEnvelope(
                    IsPresented ? "render_schedule_presented" : "render_schedule_request",
                    tier: 1,
                    Utc,
                    ElapsedMs,
                    QpcTicks,
                    Tid);
                item["command"] = Command;
                if (IsPresented)
                {
                    item["actualStage"] = Selection.Stage;
                    item["actualHeight"] = Selection.Height;
                    item["actualQuality"] = Selection.Quality;
                    item["actualEffectLevel"] = Selection.EffectLevel;
                    item["sourceWidth"] = SourceWidth;
                    item["sourceHeight"] = SourceHeight;
                }
                else
                {
                    item["scene"] = Scene;
                    item["targetStage"] = Selection.Stage;
                    item["targetHeight"] = Selection.Height;
                    item["targetQuality"] = Selection.Quality;
                    item["targetEffectLevel"] = Selection.EffectLevel;
                }
                item["reason"] = Reason;
                return item;
            }
        }

        internal enum PerfWriteItemKind
        {
            SessionV2Event = 0,
            PerfTraceMark = 1,
            PerfTraceSpan = 2,
            PerfTraceCounters = 3,
            PerfTraceLegacyOnly = 4
        }

        internal sealed class PerfWriteItem
        {
            internal PerfWriteItemKind Kind;
            internal long SessionGeneration;
            internal string EventName;
            internal int Tier;
            internal DateTime Utc;
            internal double ElapsedMs;
            internal long QpcTicks;
            internal int Tid;
            internal Func<JObject> BuildPayload;
            internal PerfTelemetrySnapshot Sample;

            // PerfTrace 预捕获标量（严禁后台线程读活状态）
            internal string LegacyLine;
            internal string TraceName;
            internal string TraceDetail;
            internal double TraceDurationMs;
            internal string CounterReason;
            internal KeyValuePair<string, long>[] CounterSnapshot;
        }

        private sealed class PerfWriterRunner
        {
            private const int StateActive = 1;
            private const int StateClosing = 2;
            private const int StateClosed = 3;
            private const int StateAbandoned = 4;

            internal readonly long LifecycleEpoch;

            private readonly Channel<PerfWriteItem> _normalChannel;
            private readonly Channel<PerfWriteItem> _priorityChannel;
            private readonly object _wakeLock = new object();
            private readonly object _traceWriterLock = new object();
            private readonly ManualResetEventSlim _doneEvent = new ManualResetEventSlim(false);
            private readonly Thread _workerThread;

            private int _state = StateActive;
            private int _channelsCompleted;
            private int _wakeSignaled;
            private PerfSessionState _boundSession;
            private StreamWriter _traceWriter;
            private PerfWriteItem _terminalCounterItem;
            private string _terminalLegacyEndLine;
            private long _normalOverflowDrops;
            private long _priorityOverflowDrops;
            private long _closingDrops;
            private long _serializeFailures;

            internal PerfWriterRunner(long lifecycleEpoch)
            {
                LifecycleEpoch = lifecycleEpoch;
                // B05: 必须使用 FullMode = Wait + 生产者侧非阻塞 TryWrite，确保满队返回 false 并准确计入丢弃计数
                _normalChannel = Channel.CreateBounded<PerfWriteItem>(new BoundedChannelOptions(NormalChannelCapacity)
                {
                    SingleReader = true,
                    SingleWriter = false,
                    FullMode = BoundedChannelFullMode.Wait
                });
                _priorityChannel = Channel.CreateBounded<PerfWriteItem>(new BoundedChannelOptions(PriorityChannelCapacity)
                {
                    SingleReader = true,
                    SingleWriter = false,
                    FullMode = BoundedChannelFullMode.Wait
                });

                _workerThread = new Thread(RunLoop)
                {
                    Name = "CF7PerfWriter",
                    IsBackground = true
                };
                _workerThread.Start();
            }

            internal bool IsActive => Volatile.Read(ref _state) == StateActive;
            internal bool IsAbandoned => Volatile.Read(ref _state) == StateAbandoned;
            internal PerfSessionState BoundSession => Volatile.Read(ref _boundSession);

            internal void BindSession(PerfSessionState session)
            {
                Volatile.Write(ref _boundSession, session);
            }

            internal void AttachTraceWriter(StreamWriter writer)
            {
                lock (_traceWriterLock)
                {
                    _traceWriter = writer;
                }
            }

            /// <summary>
            /// A-011: 通过专用终态槽位注册 PerfTrace 末次计数与 legacy session/end，
            /// 即使有界通道已饱和，干净收尾时也绝不丢弃终态计数与结束标记。
            /// </summary>
            internal void SetTerminalTraceItems(PerfWriteItem counterItem, string legacyEndLine)
            {
                Volatile.Write(ref _terminalCounterItem, counterItem);
                Volatile.Write(ref _terminalLegacyEndLine, legacyEndLine);
            }

            internal bool TryEnqueue(PerfWriteItem item, bool highPriority)
            {
                if (item == null) return false;
                if (Volatile.Read(ref _state) != StateActive)
                {
                    Interlocked.Increment(ref _closingDrops);
                    return false;
                }

                Channel<PerfWriteItem> target = highPriority ? _priorityChannel : _normalChannel;
                if (!target.Writer.TryWrite(item))
                {
                    if (Volatile.Read(ref _state) != StateActive)
                        Interlocked.Increment(ref _closingDrops);
                    else if (highPriority)
                        Interlocked.Increment(ref _priorityOverflowDrops);
                    else
                        Interlocked.Increment(ref _normalOverflowDrops);
                    return false;
                }

                SignalWake();
                return true;
            }

            internal void BeginClose()
            {
                // A-012: 先关闭通道再置 _channelsCompleted，确保 RunLoop 仅在双通道完成且完全排空后退出
                Interlocked.CompareExchange(ref _state, StateClosing, StateActive);
                _priorityChannel.Writer.TryComplete();
                _normalChannel.Writer.TryComplete();
                Volatile.Write(ref _channelsCompleted, 1);
                SignalWake();
            }

            internal bool WaitDone(int timeoutMs)
            {
                if (timeoutMs <= 0) return _doneEvent.IsSet;
                return _doneEvent.Wait(timeoutMs);
            }

            internal void MarkAbandoned()
            {
                Volatile.Write(ref _state, StateAbandoned);
                _priorityChannel.Writer.TryComplete();
                _normalChannel.Writer.TryComplete();
                Volatile.Write(ref _channelsCompleted, 1);
                PerfSessionState session = Volatile.Read(ref _boundSession);
                if (session != null)
                {
                    session.Abandoned = true;
                    session.Active = false;
                }
                SignalWake();
            }

            internal PerfDropCountsSnapshot SnapshotDrops()
            {
                return new PerfDropCountsSnapshot(
                    Interlocked.Read(ref _normalOverflowDrops),
                    Interlocked.Read(ref _priorityOverflowDrops),
                    Interlocked.Read(ref _closingDrops),
                    Interlocked.Read(ref _serializeFailures));
            }

            private void SignalWake()
            {
                if (Interlocked.Exchange(ref _wakeSignaled, 1) == 0)
                {
                    lock (_wakeLock)
                    {
                        Monitor.Pulse(_wakeLock);
                    }
                }
            }

            private void RunLoop()
            {
                try
                {
                    while (true)
                    {
                        if (IsAbandoned) break;

                        bool didWork = false;
                        while (!IsAbandoned && _priorityChannel.Reader.TryRead(out PerfWriteItem pItem))
                        {
                            didWork = true;
                            ProcessItemIsolated(pItem);
                        }

                        while (!IsAbandoned && _normalChannel.Reader.TryRead(out PerfWriteItem nItem))
                        {
                            didWork = true;
                            ProcessItemIsolated(nItem);
                            while (!IsAbandoned && _priorityChannel.Reader.TryRead(out PerfWriteItem pPreempt))
                            {
                                ProcessItemIsolated(pPreempt);
                            }
                        }

                        if (didWork)
                        {
                            FlushTraceWriterBestEffort();
                        }

                        // A-012: 只有当双通道已 TryComplete() 且再次读取确认全空时才结束循环
                        if (Volatile.Read(ref _channelsCompleted) != 0)
                        {
                            if (!IsAbandoned && _priorityChannel.Reader.TryRead(out PerfWriteItem pRem))
                            {
                                ProcessItemIsolated(pRem);
                                continue;
                            }
                            if (!IsAbandoned && _normalChannel.Reader.TryRead(out PerfWriteItem nRem))
                            {
                                ProcessItemIsolated(nRem);
                                continue;
                            }
                            break;
                        }

                        if (!didWork)
                        {
                            lock (_wakeLock)
                            {
                                if (Interlocked.Exchange(ref _wakeSignaled, 0) == 0
                                    && Volatile.Read(ref _channelsCompleted) == 0
                                    && !IsAbandoned)
                                {
                                    Monitor.Wait(_wakeLock, 250);
                                }
                            }
                        }
                    }
                }
                catch
                {
                    // 后台诊断写线程严禁因未预期异常崩溃进程
                }
                finally
                {
                    // A-010: 无论正常退出还是异常退出，强制关闭通道与终态标记，绝不遗留 StateActive
                    _priorityChannel.Writer.TryComplete();
                    _normalChannel.Writer.TryComplete();
                    Volatile.Write(ref _channelsCompleted, 1);
                    try
                    {
                        if (!IsAbandoned) FinalizeCleanly();
                    }
                    catch { }
                    finally
                    {
                        // Abandonment can happen during final counters, a flush or a close.
                        // Release only this runner's handles, even when shutdown already returned.
                        if (Interlocked.CompareExchange(ref _state, StateClosed, StateClosing) != StateClosing)
                        {
                            if (IsAbandoned)
                            {
                                try { CloseOwnedStreamsAfterAbandon(); } catch { }
                            }
                            else Interlocked.CompareExchange(ref _state, StateClosed, StateActive);
                        }
                        _doneEvent.Set();
                    }
                }
            }

            /// <summary>
            /// A-010: 逐条隔离负载构造、信封合并与序列化异常，防止单条坏事件杀死 CF7PerfWriter 循环。
            /// </summary>
            private void ProcessItemIsolated(PerfWriteItem item)
            {
                if (item == null || IsAbandoned) return;
                try
                {
                    switch (item.Kind)
                    {
                        case PerfWriteItemKind.SessionV2Event:
                            ProcessSessionV2Item(item);
                            break;
                        case PerfWriteItemKind.PerfTraceMark:
                        case PerfWriteItemKind.PerfTraceSpan:
                        case PerfWriteItemKind.PerfTraceCounters:
                            ProcessPerfTraceItem(item);
                            break;
                        case PerfWriteItemKind.PerfTraceLegacyOnly:
                            WriteLegacyTraceLine(item.LegacyLine);
                            break;
                    }
                }
                catch
                {
                    Interlocked.Increment(ref _serializeFailures);
                }
            }

            private void ProcessSessionV2Item(PerfWriteItem item)
            {
                PerfSessionState session = Volatile.Read(ref _boundSession);
                if (session == null || item.SessionGeneration != session.Generation)
                {
                    Interlocked.Increment(ref _closingDrops);
                    return;
                }

                if (item.Sample != null)
                {
                    WritePerfSessionSample(item.Sample, item);
                    return;
                }

                JObject payload = item.BuildPayload != null ? item.BuildPayload() : new JObject();
                if (payload == null)
                    payload = new JObject();

                JObject envelope = CreatePerfEnvelope(
                    item.EventName, item.Tier, item.Utc, item.ElapsedMs, item.QpcTicks, item.Tid);
                foreach (JProperty prop in payload.Properties())
                {
                    if (!envelope.ContainsKey(prop.Name))
                        envelope[prop.Name] = prop.Value;
                }

                WriteAsyncSessionEvent(session, envelope);
            }

            private void ProcessPerfTraceItem(PerfWriteItem item)
            {
                if (!string.IsNullOrEmpty(item.LegacyLine))
                    WriteLegacyTraceLine(item.LegacyLine);

                PerfSessionState session = Volatile.Read(ref _boundSession);
                if (session == null || item.SessionGeneration == 0 || item.SessionGeneration != session.Generation)
                    return;

                JObject envelope;
                if (item.Kind == PerfWriteItemKind.PerfTraceMark)
                {
                    envelope = CreatePerfEnvelope("mark", item.Tier, item.Utc, item.ElapsedMs, item.QpcTicks, item.Tid);
                    envelope["name"] = item.TraceName ?? "";
                    envelope["detail"] = item.TraceDetail != null ? (JToken)item.TraceDetail : JValue.CreateNull();
                }
                else if (item.Kind == PerfWriteItemKind.PerfTraceSpan)
                {
                    envelope = CreatePerfEnvelope("span", item.Tier, item.Utc, item.ElapsedMs, item.QpcTicks, item.Tid);
                    envelope["name"] = item.TraceName ?? "";
                    envelope["durationMs"] = Math.Round(Math.Max(0.0, item.TraceDurationMs), 3);
                    envelope["detail"] = item.TraceDetail != null ? (JToken)item.TraceDetail : JValue.CreateNull();
                }
                else
                {
                    PerfDropCountsSnapshot drops = SnapshotDrops();
                    bool hasCounters = item.CounterSnapshot != null && item.CounterSnapshot.Length > 0;
                    if (!hasCounters && drops.Total == 0)
                        return;

                    envelope = CreatePerfEnvelope("counter_flush", 1, item.Utc, item.ElapsedMs, item.QpcTicks, item.Tid);
                    envelope["reason"] = item.CounterReason ?? "unspecified";
                    var countersObj = new JObject();
                    if (hasCounters)
                    {
                        for (int i = 0; i < item.CounterSnapshot.Length; i++)
                            countersObj[item.CounterSnapshot[i].Key] = item.CounterSnapshot[i].Value;
                    }
                    envelope["counters"] = countersObj;
                    envelope["drops"] = drops.ToJson();
                }

                WriteAsyncSessionEvent(session, envelope);
            }

            private void WriteAsyncSessionEvent(PerfSessionState session, JObject envelope)
            {
                string failureToReport = null;
                bool serializeFailed = false;
                lock (session.FileLock)
                {
                    if (IsAbandoned || session.Abandoned || session.Writer == null)
                        return;
                    WritePerfEventLocked(session, envelope, isTerminal: false, out failureToReport, out serializeFailed);
                }
                if (serializeFailed)
                    Interlocked.Increment(ref _serializeFailures);
                ReportPerfSessionDisabledUnlocked(failureToReport);
            }

            private void WriteLegacyTraceLine(string line)
            {
                if (string.IsNullOrEmpty(line)) return;
                lock (_traceWriterLock)
                {
                    if (_traceWriter == null) return;
                    try { _traceWriter.WriteLine(line); } catch { }
                }
            }

            private void FlushTraceWriterBestEffort()
            {
                lock (_traceWriterLock)
                {
                    if (_traceWriter == null) return;
                    try { _traceWriter.Flush(); } catch { }
                }
            }

            private void FinalizeCleanly()
            {
                // A-011: 处理专用终态计数与 legacy session/end（绕开有界通道饱和丢弃）
                PerfWriteItem terminalCounters = Interlocked.Exchange(ref _terminalCounterItem, null);
                if (terminalCounters != null)
                {
                    ProcessItemIsolated(terminalCounters);
                }

                string terminalEndLine = Interlocked.Exchange(ref _terminalLegacyEndLine, null);
                if (!string.IsNullOrEmpty(terminalEndLine))
                {
                    WriteLegacyTraceLine(terminalEndLine);
                }

                PerfDropCountsSnapshot finalDrops = SnapshotDrops();
                lock (_sessionControlLock)
                {
                    if (ReferenceEquals(_activeRunner, this) && !IsAbandoned)
                        _lastCompletedDrops = finalDrops;
                }

                PerfSessionState session = Volatile.Read(ref _boundSession);
                if (session != null)
                {
                    FinalizePerfSessionOnWorker(session, finalDrops);
                }

                lock (_traceWriterLock)
                {
                    if (_traceWriter != null)
                    {
                        try
                        {
                            _traceWriter.Flush();
                            _traceWriter.Close();
                        }
                        catch { }
                        _traceWriter = null;
                    }
                }
            }

            private void CloseOwnedStreamsAfterAbandon()
            {
                PerfSessionState session = Interlocked.Exchange(ref _boundSession, null);
                if (session != null)
                {
                    // 仅关闭本已放弃会话的自持流，绝不碰全局新会话状态
                    bool lockTaken = false;
                    try
                    {
                        lockTaken = Monitor.TryEnter(session.FileLock, 100);
                        if (lockTaken)
                        {
                            StreamWriter owned = Interlocked.Exchange(ref session.Writer, null);
                            if (owned != null)
                            {
                                try { owned.Close(); } catch { }
                            }
                        }
                    }
                    finally
                    {
                        if (lockTaken) Monitor.Exit(session.FileLock);
                    }
                }
                lock (_traceWriterLock)
                {
                    if (_traceWriter != null)
                    {
                        try { _traceWriter.Close(); } catch { }
                        _traceWriter = null;
                    }
                }
            }
        }

        // 测试 sink：非 null 时 Log() 短路，不写文件不写 UI。
        private static volatile Action<string> _sink;

        public static void SetSink(Action<string> sink) { _sink = sink; }
        public static void ResetSink() { _sink = null; }

        /// <summary>launcher.log 文件路径（供 /logs endpoint 读取）。</summary>
        public static string LogFilePath { get { return _logFilePath; } }

        /// <summary>
        /// 初始化 UI 日志通道。由 GuardianForm 构造函数调用。
        /// </summary>
        public static void Init(Form form, TextBox logBox)
        {
            _form = form;
            _logBox = logBox;
        }

        /// <summary>
        /// 启用文件日志通道。在 projectRoot 确定后调用，不影响已初始化的 UI 通道。
        /// </summary>
        public static void InitFileLog(string projectRoot)
        {
            InitFileLog(projectRoot, null, null);
        }

        internal static void InitFileLog(string projectRoot, Func<DateTime> utcNow,
            Func<double> monotonicNowMs)
        {
            _perfUtcNow = utcNow ?? (() => DateTime.UtcNow);
            _perfNowMs = monotonicNowMs ??
                (() => Stopwatch.GetTimestamp() * 1000.0 / Stopwatch.Frequency);
            PerfSessionWriteFailureForTests = null;
            SetupFileLog(projectRoot);
            SetupPerfSession(projectRoot);
        }

        internal static string PerfSessionLogPath
        {
            get
            {
                PerfSessionState s = Volatile.Read(ref _currentSession);
                return s != null ? s.LogPath : _lastPerfSessionLogPath;
            }
        }

        private static PerfWriterRunner EnsureActiveRunnerLocked(long epoch)
        {
            if (epoch <= 0 || epoch < DiagnosticsShutdown.CurrentActiveEpoch)
                return null;
            if (_activeRunner != null && _activeRunner.IsActive && _activeRunner.LifecycleEpoch == epoch)
                return _activeRunner;
            if (_activeRunner != null && _activeRunner.LifecycleEpoch > epoch)
                return null;
            var runner = new PerfWriterRunner(epoch);
            _lastCompletedDrops = default;
            Volatile.Write(ref _activeRunner, runner);
            return runner;
        }

        internal static bool AttachPerfTraceStream(long epoch, StreamWriter writer, string legacySessionStartLine)
        {
            PerfWriterRunner runner;
            lock (_sessionControlLock)
            {
                runner = EnsureActiveRunnerLocked(epoch);
                if (runner == null) return false;
                runner.AttachTraceWriter(writer);
            }
            if (!string.IsNullOrEmpty(legacySessionStartLine))
            {
                runner.TryEnqueue(new PerfWriteItem
                {
                    Kind = PerfWriteItemKind.PerfTraceLegacyOnly,
                    LegacyLine = legacySessionStartLine
                }, highPriority: false);
            }
            return true;
        }

        internal static void SetTerminalPerfTraceItems(
            long closingEpoch,
            string counterReason,
            KeyValuePair<string, long>[] counterSnapshot,
            string legacyCountersLine,
            string legacyEndLine,
            long qpcTicks,
            int tid,
            DateTime utcNow)
        {
            PerfWriterRunner runner;
            lock (_sessionControlLock)
            {
                runner = _activeRunner;
            }
            if (runner == null || runner.LifecycleEpoch != closingEpoch)
                return;

            PerfWriteItem counterItem = null;
            PerfSessionState session = runner.BoundSession;
            long sessionGen = (session != null && session.Active && !session.Abandoned) ? session.Generation : 0;
            bool hasCounters = counterSnapshot != null && counterSnapshot.Length > 0;
            if (hasCounters || runner.SnapshotDrops().Total > 0 || !string.IsNullOrEmpty(legacyCountersLine))
            {
                double elapsedMs = session != null ? CaptureElapsedMs(session) : 0.0;
                counterItem = new PerfWriteItem
                {
                    Kind = PerfWriteItemKind.PerfTraceCounters,
                    SessionGeneration = sessionGen,
                    Tier = 1,
                    Utc = utcNow,
                    ElapsedMs = elapsedMs,
                    QpcTicks = qpcTicks,
                    Tid = tid,
                    LegacyLine = legacyCountersLine,
                    CounterReason = counterReason,
                    CounterSnapshot = counterSnapshot ?? Array.Empty<KeyValuePair<string, long>>()
                };
            }

            runner.SetTerminalTraceItems(counterItem, legacyEndLine);
        }

        internal static void EnqueuePerfTraceMark(
            long traceEpoch, string name, string detail, int tier, long qpcTicks, int tid, DateTime utcNow, string legacyLine)
        {
            PerfWriterRunner runner = Volatile.Read(ref _activeRunner);
            if (runner == null || runner.LifecycleEpoch != traceEpoch) return;

            PerfSessionState session = runner.BoundSession;
            long sessionGen = (session != null && session.Active && !session.Abandoned) ? session.Generation : 0;
            double elapsedMs = sessionGen != 0 ? CaptureElapsedMs(session) : 0.0;
            runner.TryEnqueue(new PerfWriteItem
            {
                Kind = PerfWriteItemKind.PerfTraceMark,
                SessionGeneration = sessionGen,
                Tier = tier,
                Utc = utcNow,
                ElapsedMs = elapsedMs,
                QpcTicks = qpcTicks,
                Tid = tid,
                LegacyLine = legacyLine,
                TraceName = name,
                TraceDetail = detail
            }, highPriority: false);
        }

        internal static void EnqueuePerfTraceSpan(
            long traceEpoch, string name, double durationMs, string detail, int tier, long qpcTicks, int tid, DateTime utcNow, string legacyLine)
        {
            PerfWriterRunner runner = Volatile.Read(ref _activeRunner);
            if (runner == null || runner.LifecycleEpoch != traceEpoch) return;

            PerfSessionState session = runner.BoundSession;
            long sessionGen = (session != null && session.Active && !session.Abandoned) ? session.Generation : 0;
            double elapsedMs = sessionGen != 0 ? CaptureElapsedMs(session) : 0.0;
            runner.TryEnqueue(new PerfWriteItem
            {
                Kind = PerfWriteItemKind.PerfTraceSpan,
                SessionGeneration = sessionGen,
                Tier = tier,
                Utc = utcNow,
                ElapsedMs = elapsedMs,
                QpcTicks = qpcTicks,
                Tid = tid,
                LegacyLine = legacyLine,
                TraceName = name,
                TraceDetail = detail,
                TraceDurationMs = durationMs
            }, highPriority: false);
        }

        internal static void EnqueuePerfTraceCounters(
            long traceEpoch, string reason, KeyValuePair<string, long>[] snapshot, long qpcTicks, int tid, DateTime utcNow, string legacyLine)
        {
            PerfWriterRunner runner = Volatile.Read(ref _activeRunner);
            if (runner == null || runner.LifecycleEpoch != traceEpoch) return;

            PerfSessionState session = runner.BoundSession;
            long sessionGen = (session != null && session.Active && !session.Abandoned) ? session.Generation : 0;
            double elapsedMs = sessionGen != 0 ? CaptureElapsedMs(session) : 0.0;
            runner.TryEnqueue(new PerfWriteItem
            {
                Kind = PerfWriteItemKind.PerfTraceCounters,
                SessionGeneration = sessionGen,
                Tier = 1,
                Utc = utcNow,
                ElapsedMs = elapsedMs,
                QpcTicks = qpcTicks,
                Tid = tid,
                LegacyLine = legacyLine,
                CounterReason = reason,
                CounterSnapshot = snapshot
            }, highPriority: false);
        }

        internal static void EnqueuePerfEvent(
            string eventName, int tier, Func<JObject> buildPayload, bool highPriority = false)
        {
            EnqueuePerfEvent(
                eventName,
                tier,
                Stopwatch.GetTimestamp(),
                Thread.CurrentThread.ManagedThreadId,
                buildPayload,
                highPriority);
        }

        internal static void EnqueuePerfEvent(
            string eventName, int tier, long qpcTicks, int tid, Func<JObject> buildPayload, bool highPriority = false)
        {
            EnqueuePerfEventCore(0, eventName, tier, qpcTicks, tid, buildPayload, highPriority);
        }

        /// <summary>
        /// 带期望会话世代校验的异步入队接口（供后台采样器防止跨会话串写，A-008）。
        /// </summary>
        internal static void EnqueuePerfEventForGeneration(
            long expectedGeneration, string eventName, int tier, long qpcTicks, int tid, Func<JObject> buildPayload, bool highPriority = false)
        {
            if (expectedGeneration <= 0) return;
            EnqueuePerfEventCore(expectedGeneration, eventName, tier, qpcTicks, tid, buildPayload, highPriority);
        }

        private static void EnqueuePerfEventCore(
            long requiredGeneration, string eventName, int tier, long qpcTicks, int tid, Func<JObject> buildPayload, bool highPriority)
        {
            if (string.IsNullOrEmpty(eventName)) return;
            try
            {
                PerfWriterRunner runner = Volatile.Read(ref _activeRunner);
                if (runner == null) return;

                PerfSessionState session = Volatile.Read(ref _currentSession);
                if (session == null || !session.Active || session.Abandoned)
                {
                    if (!runner.IsActive)
                        runner.TryEnqueue(new PerfWriteItem { Kind = PerfWriteItemKind.SessionV2Event }, highPriority);
                    return;
                }

                if (requiredGeneration > 0 && session.Generation != requiredGeneration)
                    return;

                if (runner.LifecycleEpoch != session.LifecycleEpoch)
                    return;

                DateTime utc = _perfUtcNow().ToUniversalTime();
                double elapsedMs = CaptureElapsedMs(session);
                long qpc = qpcTicks > 0 ? qpcTicks : Stopwatch.GetTimestamp();
                int threadId = tid > 0 ? tid : Thread.CurrentThread.ManagedThreadId;

                runner.TryEnqueue(new PerfWriteItem
                {
                    Kind = PerfWriteItemKind.SessionV2Event,
                    SessionGeneration = session.Generation,
                    EventName = eventName,
                    Tier = tier,
                    Utc = utc,
                    ElapsedMs = elapsedMs,
                    QpcTicks = qpc,
                    Tid = threadId,
                    BuildPayload = buildPayload
                }, highPriority);
            }
            catch
            {
                // 诊断入队绝不向业务调用方（含 teardown finally 块）抛出异常
            }
        }

        private static double CaptureElapsedMs(PerfSessionState session)
        {
            double elapsed = _perfNowMs() - session.StartedMs;
            return Math.Round(elapsed > 0.0 ? elapsed : 0.0, 3);
        }

        private static void SetupFileLog(string projectRoot)
        {
            try
            {
                string logDir = Path.Combine(projectRoot, "logs");
                if (!Directory.Exists(logDir))
                    Directory.CreateDirectory(logDir);

                string logFilePath = Path.Combine(logDir, "launcher.log");
                if (_fileWriter != null)
                {
                    if (_logFilePath == null)
                        _logFilePath = logFilePath;
                    return;
                }
                _logFilePath = logFilePath;

                // 启动时轮转：旧日志 → .1（保留 1 份备份）
                if (File.Exists(_logFilePath))
                {
                    FileInfo fi = new FileInfo(_logFilePath);
                    if (fi.Length > 2 * 1024 * 1024
                        || fi.LastWriteTime.Date < DateTime.Now.Date)
                    {
                        string backup = _logFilePath + ".1";
                        try { File.Delete(backup); } catch { }
                        try { File.Move(_logFilePath, backup); } catch { }
                    }
                }

                _fileWriter = new StreamWriter(_logFilePath, true, System.Text.Encoding.UTF8);
                _fileWriter.AutoFlush = true;

                // 会话分隔符
                _fileWriter.WriteLine();
                _fileWriter.WriteLine("════════ " + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " ════════");
            }
            catch (Exception ex)
            {
                System.Diagnostics.Debug.Write("[LogManager] File log init failed: " + ex.Message);
            }
        }

        private static void SetupPerfSession(string projectRoot)
        {
            // A-003: 先占住生命周期并注册 epoch，确保即便 SetupPerfSession 失败，Shutdown() 也能复位 _perfSessionLifecycleActive
            long epoch;
            lock (_sessionControlLock)
            {
                if (_perfSessionLifecycleActive) return;
                epoch = DiagnosticsShutdown.EnsureLifecycleActive();
                _perfSessionLifecycleActive = true;
                _perfSessionLifecycleEpoch = epoch;
                LastRetentionOvershootBytes = 0;
            }

            string failureToReport = null;
            FileStream stream = null;
            PerfSessionState session = null;

            try
            {
                if (string.IsNullOrWhiteSpace(projectRoot))
                    throw new ArgumentException("projectRoot is empty", nameof(projectRoot));

                // A-002: 信任边界必须是归一化的 projectRoot（绝不使用 directory 自身作为信任根）
                string trustedRoot = Path.TrimEndingDirectorySeparator(Path.GetFullPath(projectRoot));
                string directory = Path.Combine(trustedRoot, "logs", "perf-sessions");

                if (!PathGuard.IsSafeNonReparsePathAllowMissingLeaf(directory, trustedRoot))
                    throw new IOException("perf_session_unsafe_path");

                Directory.CreateDirectory(directory);

                if (!PathGuard.IsSafeNonReparseUnderRoot(directory, trustedRoot))
                    throw new IOException("perf_session_unsafe_path");

                PruneHistoricalPerfSessions(directory, trustedRoot);

                string stamp = _perfUtcNow().ToUniversalTime()
                    .ToString("yyyyMMdd'T'HHmmss.fffffff'Z'", CultureInfo.InvariantCulture);
                string pidText = Environment.ProcessId.ToString(CultureInfo.InvariantCulture);
                string basePrefix = stamp + "-" + pidText + "-" + ProfileSession.RunId;
                string candidatePath = Path.Combine(directory, basePrefix + ".jsonl");
                string createdPath = null;

                // B04: 以 CreateNew 原子创建；若 Windows ERROR_FILE_EXISTS(80) / ERROR_ALREADY_EXISTS(183)
                // 碰撞（如同 UTC 重启），追加 -<sessionGuidN> 重试，绝不覆盖旧会话且不重置 Process RunId。
                for (int attempt = 0; attempt < 5; attempt++)
                {
                    if (!PathGuard.IsSafeNonReparsePathAllowMissingLeaf(candidatePath, trustedRoot))
                        throw new IOException("perf_session_unsafe_path");
                    try
                    {
                        stream = new FileStream(candidatePath, FileMode.CreateNew, FileAccess.Write, FileShare.Read);
                        createdPath = candidatePath;
                        break;
                    }
                    catch (IOException ioEx) when (IsFileAlreadyExistsHResult(ioEx.HResult) && attempt < 4)
                    {
                        candidatePath = Path.Combine(
                            directory, basePrefix + "-" + Guid.NewGuid().ToString("N") + ".jsonl");
                    }
                }

                if (stream == null || createdPath == null)
                    throw new IOException("perf_session_create_failed");

                var writer = new StreamWriter(stream, Utf8NoBom)
                {
                    AutoFlush = true,
                    NewLine = "\n"
                };
                stream = null;

                long sessionGen = Interlocked.Increment(ref _nextSessionGeneration);
                string sessionId = Guid.NewGuid().ToString("N");
                double startedMs = _perfNowMs();
                session = new PerfSessionState(sessionGen, epoch, sessionId, createdPath, writer, startedMs)
                {
                    TrustedRoot = trustedRoot
                };

                long qpcSessionStart = Stopwatch.GetTimestamp();
                int tid = Thread.CurrentThread.ManagedThreadId;

                Assembly core = typeof(LogManager).Assembly;
                string mvid = core.ManifestModule.ModuleVersionId.ToString("D");
                string fileVersion = string.IsNullOrEmpty(core.Location) ? null
                    : FileVersionInfo.GetVersionInfo(core.Location).FileVersion;
                string identity = ReadRuntimeBuildIdentity(core.Location, out string identityReason);

                var start = CreatePerfEnvelope(
                    "session_start",
                    tier: 1,
                    _perfUtcNow().ToUniversalTime(),
                    elapsedMs: 0.0,
                    qpcSessionStart,
                    tid);
                start["schema"] = "cf7.perf-profile.v2";
                start["sessionId"] = sessionId;
                start["utcOrigin"] = ProfileSession.UtcOrigin.ToString("O", CultureInfo.InvariantCulture);
                start["qpcOrigin"] = ProfileSession.QpcOrigin;
                start["qpcSessionStart"] = qpcSessionStart;
                start["qpcFreq"] = ProfileSession.QpcFreq;
                start["is64BitProcess"] = Environment.Is64BitProcess;
                start["is64BitOS"] = Environment.Is64BitOperatingSystem;
                start["processorCount"] = Environment.ProcessorCount;
                start["pid"] = Environment.ProcessId;
                start["coreMvid"] = mvid;
                start["coreFileVersion"] = fileVersion;
                start["buildIdentity"] = identity;
                start["buildIdentityReason"] = identity == null ? identityReason : null;
                start["taskProgress"] = JValue.CreateNull();
                start["taskProgressReason"] = "not_exported";
                start["quotaOvershootBytes"] = LastRetentionOvershootBytes;

                bool startWritten;
                lock (session.FileLock)
                {
                    startWritten = WritePerfEventLocked(session, start, isTerminal: true, out failureToReport, out _);
                }

                if (startWritten)
                {
                    lock (_sessionControlLock)
                    {
                        if (_perfSessionLifecycleActive && _perfSessionLifecycleEpoch == epoch)
                        {
                            PerfWriterRunner runner = EnsureActiveRunnerLocked(epoch);
                            if (runner != null)
                            {
                                _lastPerfSessionLogPath = createdPath;
                                Volatile.Write(ref _currentSession, session);
                                runner.BindSession(session);
                            }
                            else
                            {
                                startWritten = false;
                            }
                        }
                        else
                        {
                            // 若在建文件期间本 epoch 已被并发收尾，立即安全释放不再挂全局
                            startWritten = false;
                        }
                    }

                    if (!startWritten)
                    {
                        lock (session.FileLock)
                        {
                            session.DisableLocked("epoch_closed_during_init");
                        }
                    }
                }
            }
            catch (Exception ex)
            {
                try { stream?.Close(); } catch { }
                if (session != null)
                {
                    lock (session.FileLock)
                    {
                        failureToReport = session.DisableLocked(ex.GetType().Name);
                    }
                }
                else
                {
                    failureToReport = ex.GetType().Name;
                }
            }

            // H01: 严禁在持有任何 session FileLock 期间调用 LogManager.Log / OnLogLine
            ReportPerfSessionDisabledUnlocked(failureToReport);
        }

        private static bool IsFileAlreadyExistsHResult(int hresult)
        {
            int win32 = hresult & 0xFFFF;
            return win32 == 80 || win32 == 183;
        }

        /// <summary>
        /// 目录留存裁剪：为当前文件与原子滚动临时副本预留容量，再按时间裁剪历史。
        /// 每个候选文件与目录均相对 trustedProjectRoot 校验，拒绝重解析点。
        /// </summary>
        private static void PruneHistoricalPerfSessions(string directory, string trustedProjectRoot)
        {
            try
            {
                if (!PathGuard.IsSafeNonReparseUnderRoot(directory, trustedProjectRoot))
                    return;

                int maxFiles = MaxPerfSessionFilesForTests > 0 ? MaxPerfSessionFilesForTests : DefaultMaxPerfSessionFiles;
                long maxDirBytes = MaxPerfSessionDirBytesForTests > 0 ? MaxPerfSessionDirBytesForTests : DefaultMaxPerfSessionDirBytes;
                long maxFileBytes = MaxPerfSessionFileBytesForTests > 0 ? MaxPerfSessionFileBytesForTests : DefaultMaxPerfSessionFileBytes;

                int maxHistoricalFiles = Math.Max(0, maxFiles - 1);
                long activeReserve = Math.Min(maxFileBytes + PerfRollBudget(maxFileBytes), maxDirBytes);
                PruneAbandonedRolls(directory, trustedProjectRoot);
                long historicalBudgetBytes = Math.Max(0L, maxDirBytes - activeReserve);

                string[] paths = Directory.GetFiles(directory, "*.jsonl", SearchOption.TopDirectoryOnly);
                var candidates = new List<(string Path, DateTime LastWriteUtc, long Length)>(paths.Length);
                long totalBytes = 0;

                for (int i = 0; i < paths.Length; i++)
                {
                    string candidate = paths[i];
                    if (!PathGuard.IsSafeNonReparseUnderRoot(candidate, trustedProjectRoot))
                        continue;
                    try
                    {
                        var fi = new FileInfo(candidate);
                        long len = fi.Length;
                        candidates.Add((fi.FullName, fi.LastWriteTimeUtc, len));
                        totalBytes += len;
                    }
                    catch { }
                }

                candidates.Sort(static (a, b) =>
                {
                    int cmp = a.LastWriteUtc.CompareTo(b.LastWriteUtc);
                    return cmp != 0 ? cmp : StringComparer.OrdinalIgnoreCase.Compare(a.Path, b.Path);
                });

                int remainingCount = candidates.Count;
                for (int i = 0; i < candidates.Count; i++)
                {
                    if (remainingCount <= maxHistoricalFiles && totalBytes <= historicalBudgetBytes)
                        break;

                    var entry = candidates[i];
                    if (!PathGuard.IsSafeNonReparseUnderRoot(entry.Path, trustedProjectRoot))
                        continue;

                    try
                    {
                        File.Delete(entry.Path);
                        totalBytes -= entry.Length;
                        remainingCount--;
                    }
                    catch
                    {
                        // 被外部进程锁定：保留计数以准确上报 quotaOvershootBytes
                    }
                }

                LastRetentionOvershootBytes = totalBytes > historicalBudgetBytes
                    ? totalBytes - historicalBudgetBytes
                    : 0L;
            }
            catch
            {
                // 裁剪失败不影响新会话创建
            }
        }

        private static string ReadRuntimeBuildIdentity(string assemblyLocation, out string reason)
        {
            reason = null;
            try
            {
                if (string.IsNullOrEmpty(assemblyLocation))
                {
                    reason = "core_location_unavailable";
                    return null;
                }
                string directory = Path.GetDirectoryName(assemblyLocation);
                string path = Path.Combine(directory, "cf7-runtime-manifest.tsv");
                if (!File.Exists(path))
                {
                    reason = "runtime_manifest_unavailable";
                    return null;
                }
                string identity = null;
                foreach (string line in File.ReadLines(path))
                {
                    string[] fields = line.Split('\t');
                    if (fields.Length != 2 || fields[0] != "buildIdentityHash") continue;
                    if (identity != null || !IsSha256(fields[1]))
                    {
                        reason = "runtime_manifest_identity_invalid";
                        return null;
                    }
                    identity = fields[1];
                }
                if (identity == null) reason = "runtime_manifest_identity_unavailable";
                return identity;
            }
            catch (Exception ex)
            {
                reason = "runtime_manifest_" + ex.GetType().Name;
                return null;
            }
        }

        private static bool IsSha256(string value)
        {
            if (value == null || value.Length != 64) return false;
            foreach (char c in value)
                if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F'))) return false;
            return true;
        }

        private static JObject CreatePerfEnvelope(
            string name, int tier, DateTime utc, double elapsedMs, long qpcTicks, int tid)
        {
            return new JObject
            {
                ["event"] = name,
                ["utc"] = utc.ToUniversalTime().ToString("O", CultureInfo.InvariantCulture),
                ["elapsedMs"] = Math.Round(elapsedMs > 0.0 ? elapsedMs : 0.0, 3),
                ["v"] = 2,
                ["runId"] = ProfileSession.RunId,
                ["tMs"] = Math.Round(ProfileSession.ElapsedFromOriginMs(qpcTicks), 3),
                ["tid"] = tid,
                ["tier"] = tier
            };
        }

        private static JObject NewPerfEvent(PerfSessionState session, string name, int tier = 1)
        {
            double elapsed = Math.Max(0.0, _perfNowMs() - session.StartedMs);
            return CreatePerfEnvelope(
                name,
                tier,
                _perfUtcNow().ToUniversalTime(),
                elapsed,
                Stopwatch.GetTimestamp(),
                Thread.CurrentThread.ManagedThreadId);
        }

        private static JToken NullableValue<T>(T? value) where T : struct
        {
            return value.HasValue ? new JValue(value.Value) : JValue.CreateNull();
        }

        internal static void EnqueueRenderScheduleRequest(long command, int scene,
            RenderSelection target, string reason)
        {
            PerfSessionState session = Volatile.Read(ref _currentSession);
            if (session == null || !session.Active || session.Abandoned) return;
            string failureToReport = null;
            try
            {
                lock (session.QueueLock)
                {
                    if (!session.Active || session.Abandoned || !ReferenceEquals(Volatile.Read(ref _currentSession), session))
                        return;
                    DateTime utc = _perfUtcNow().ToUniversalTime();
                    double elapsedMs = Math.Round(Math.Max(0.0, _perfNowMs() - session.StartedMs), 3);
                    session.QueuedEvents.Enqueue(QueuedPerfSessionEvent.ForRequest(
                        utc, elapsedMs, Stopwatch.GetTimestamp(), Thread.CurrentThread.ManagedThreadId,
                        command, scene, target, reason));
                }
            }
            catch (Exception ex)
            {
                lock (session.FileLock)
                {
                    if (!session.Abandoned && ReferenceEquals(Volatile.Read(ref _currentSession), session))
                        failureToReport = session.DisableLocked(ex.GetType().Name);
                }
            }
            ReportPerfSessionDisabledUnlocked(failureToReport);
        }

        internal static void EnqueueRenderSchedulePresented(long command,
            RenderSelection actual, System.Drawing.Size source, string reason)
        {
            PerfSessionState session = Volatile.Read(ref _currentSession);
            if (session == null || !session.Active || session.Abandoned) return;
            string failureToReport = null;
            try
            {
                lock (session.QueueLock)
                {
                    if (!session.Active || session.Abandoned || !ReferenceEquals(Volatile.Read(ref _currentSession), session))
                        return;
                    DateTime utc = _perfUtcNow().ToUniversalTime();
                    double elapsedMs = Math.Round(Math.Max(0.0, _perfNowMs() - session.StartedMs), 3);
                    session.QueuedEvents.Enqueue(QueuedPerfSessionEvent.ForPresented(
                        utc, elapsedMs, Stopwatch.GetTimestamp(), Thread.CurrentThread.ManagedThreadId,
                        command, actual, source, reason));
                }
            }
            catch (Exception ex)
            {
                lock (session.FileLock)
                {
                    if (!session.Abandoned && ReferenceEquals(Volatile.Read(ref _currentSession), session))
                        failureToReport = session.DisableLocked(ex.GetType().Name);
                }
            }
            ReportPerfSessionDisabledUnlocked(failureToReport);
        }

        private static JObject[] DrainPerfSessionEventObjects(PerfSessionState session, bool requireActive)
        {
            QueuedPerfSessionEvent[] drained;
            lock (session.QueueLock)
            {
                if (requireActive && (!session.Active || session.Abandoned || !ReferenceEquals(Volatile.Read(ref _currentSession), session)))
                    return Array.Empty<JObject>();
                if (session.QueuedEvents.Count == 0) return Array.Empty<JObject>();
                drained = session.QueuedEvents.ToArray();
                session.QueuedEvents.Clear();
            }
            JObject[] objects = new JObject[drained.Length];
            for (int i = 0; i < drained.Length; i++)
                objects[i] = drained[i].ToJsonObject();
            return objects;
        }

        // Timer callbacks never enter FileLock or wait for disk. Capture generation, immutable
        // snapshot ownership and the time of observation before handing off to the writer.
        internal static void EnqueuePerfSessionSample(long generation, PerfTelemetrySnapshot snapshot)
        {
            PerfWriterRunner runner = Volatile.Read(ref _activeRunner);
            PerfSessionState session = runner?.BoundSession;
            if (session == null || !session.Active || session.Abandoned ||
                session.Generation != generation || snapshot == null) return;
            runner.TryEnqueue(new PerfWriteItem
            {
                Kind = PerfWriteItemKind.SessionV2Event,
                SessionGeneration = generation,
                Sample = snapshot,
                Utc = _perfUtcNow().ToUniversalTime(),
                ElapsedMs = CaptureElapsedMs(session),
                QpcTicks = Stopwatch.GetTimestamp(),
                Tid = Thread.CurrentThread.ManagedThreadId
            }, highPriority: false);
        }

        internal static void WritePerfSessionSample(PerfTelemetrySnapshot snapshot, PerfWriteItem captured = null)
        {
            if (snapshot == null) return;
            // A-004: 捕获本代会话对象，全链路绑定 session.Generation / session.QueueLock / session.FileLock
            PerfSessionState session = Volatile.Read(ref _currentSession);
            if (session == null || !session.Active || session.Abandoned ||
                (captured != null && captured.SessionGeneration != session.Generation)) return;

            string failureToReport = null;
            try
            {
                JObject[] queuedObjects = DrainPerfSessionEventObjects(session, requireActive: true);
                if (!session.Active || session.Abandoned || !ReferenceEquals(Volatile.Read(ref _currentSession), session))
                    return;

                var item = captured == null ? NewPerfEvent(session, "perf_sample", tier: 1)
                    : CreatePerfEnvelope("perf_sample", 1, captured.Utc, captured.ElapsedMs, captured.QpcTicks, captured.Tid);
                item["frameDomain"] = "host_f_ingress";
                item["sourceFrameAvailable"] = snapshot.As2SampleFrame.HasValue;
                item["as2SampleFrame"] = NullableValue(snapshot.As2SampleFrame);
                item["connectionGeneration"] = NullableValue(snapshot.ConnectionGeneration);
                item["hostFrameOrdinal"] = NullableValue(snapshot.HostFrameOrdinal);
                item["sourceScene"] = NullableValue(snapshot.SourceScene);
                item["sourceSampleSequence"] = NullableValue(snapshot.SourceSampleSequence);
                item["sampleFrame"] = NullableValue(snapshot.SampleFrame);
                item["stalenessFrames"] = NullableValue(snapshot.StalenessFrames);
                item["sampleAgeMs"] = NullableValue(snapshot.SampleAgeMs);
                item["acceptedSampleFrame"] = NullableValue(snapshot.AcceptedSampleFrame);
                item["acceptedStalenessFrames"] = NullableValue(snapshot.AcceptedStalenessFrames);
                item["acceptedSampleAgeMs"] = NullableValue(snapshot.AcceptedSampleAgeMs);
                item["frameIngressAgeMs"] = NullableValue(snapshot.FrameIngressAgeMs);
                item["transportAgeMs"] = NullableValue(snapshot.TransportAgeMs);
                item["inboundCount"] = NullableValue(snapshot.InboundCount);
                item["sourceFps"] = NullableValue(snapshot.SourceFps);
                item["acceptedFps"] = NullableValue(snapshot.AcceptedFps);
                item["sampleRejectReason"] = snapshot.SampleRejectReason;
                item["paused"] = NullableValue(snapshot.Paused);
                item["foreground"] = NullableValue(snapshot.Foreground);
                item["surfaceGate"] = NullableValue(snapshot.SurfaceGate);
                item["connected"] = NullableValue(snapshot.Connected);

                lock (session.FileLock)
                {
                    if (!session.Active || session.Abandoned || session.Writer == null
                        || !ReferenceEquals(Volatile.Read(ref _currentSession), session))
                        return;

                    for (int i = 0; i < queuedObjects.Length; i++)
                    {
                        if (!WritePerfEventLocked(session, queuedObjects[i], isTerminal: false, out failureToReport, out _))
                            break;
                    }
                    if (failureToReport == null && session.Writer != null && session.Active && !session.Abandoned)
                    {
                        item["sessionSampleSequence"] = ++session.SampleSequence;
                        WritePerfEventLocked(session, item, isTerminal: false, out failureToReport, out _);
                    }
                }
            }
            catch (Exception ex)
            {
                lock (session.FileLock)
                {
                    if (!session.Abandoned && ReferenceEquals(Volatile.Read(ref _currentSession), session))
                        failureToReport = session.DisableLocked(ex.GetType().Name);
                }
            }
            ReportPerfSessionDisabledUnlocked(failureToReport);
        }

        private static bool WritePerfEventLocked(
            PerfSessionState session, JObject item, bool isTerminal, out string failureToReport, out bool serializeFailed)
        {
            failureToReport = null;
            serializeFailed = false;
            if (item == null || session.Writer == null || session.Abandoned) return false;

            long candidateSeq = session.WriteSeq + 1;
            string jsonLine;
            int lineBytes;
            try
            {
                item["writeSeq"] = candidateSeq;
                jsonLine = item.ToString(Formatting.None);
                lineBytes = Utf8NoBom.GetByteCount(jsonLine) + Utf8NoBom.GetByteCount(session.Writer.NewLine);
            }
            catch
            {
                // A-010: 单条序列化失败仅计数，绝不禁用整个 perf session 或杀死写线程
                serializeFailed = true;
                return true;
            }

            try
            {
                if (!isTerminal)
                {
                    long maxFileBytes = MaxPerfSessionFileBytesForTests > 0
                        ? MaxPerfSessionFileBytesForTests
                        : DefaultMaxPerfSessionFileBytes;
                    long headroom = maxFileBytes > TerminalHeadroomBytes
                        ? TerminalHeadroomBytes
                        : Math.Max(512L, maxFileBytes / 4);
                    long softLimit = Math.Max(0L, maxFileBytes - headroom);

                    if (session.BytesWritten + lineBytes > softLimit &&
                        !TryRollPerfSessionLocked(session, softLimit, lineBytes))
                    {
                        // Oversized record or temporarily locked/rejected rotation. Never latch the
                        // entire session off. Count the lost record, report once and retry later.
                        session.CappedDrops++;
                        if (session.Writer == null || session.Abandoned) return false;
                        if (session.Capped) return true; // Account for all remaining records in the batch.
                        session.Capped = true;
                        var truncated = NewPerfEvent(session, "session_truncated", tier: 1);
                        truncated["reason"] = "max_file_bytes";
                        truncated["bytesWritten"] = session.BytesWritten;
                        truncated["maxFileBytes"] = maxFileBytes;
                        return WritePerfEventLocked(session, truncated, isTerminal: true, out failureToReport, out serializeFailed);
                    }
                }

                PerfSessionWriteFailureForTests?.Invoke();
                if (session.Abandoned) return false;
                session.Writer.WriteLine(jsonLine);
                session.WriteSeq = candidateSeq;
                session.BytesWritten += lineBytes;
                return true;
            }
            catch (Exception ex)
            {
                failureToReport = session.DisableLocked(ex.GetType().Name);
                return false;
            }
        }

        /// <summary>
        /// 必须在释放最外层 session.FileLock 之后调用（H01）：单次上报诊断停用事件。
        /// </summary>
        private static void ReportPerfSessionDisabledUnlocked(string reportReason)
        {
            if (reportReason == null) return;
            try { Log("event=perf_session_disabled reason=" + reportReason); }
            catch { }
        }

        private static void FinalizePerfSessionOnWorker(PerfSessionState session, PerfDropCountsSnapshot finalDrops)
        {
            string failureToReport = null;
            lock (session.FileLock)
            {
                if (session.Abandoned)
                    return;

                try
                {
                    if (session.Writer != null)
                    {
                        JObject[] queuedObjects = DrainPerfSessionEventObjects(session, requireActive: false);
                        for (int i = 0; i < queuedObjects.Length && session.Writer != null; i++)
                        {
                            if (!WritePerfEventLocked(session, queuedObjects[i], isTerminal: false, out failureToReport, out _))
                                break;
                        }
                        if (failureToReport == null && session.Writer != null)
                        {
                            var end = NewPerfEvent(session, "session_end", tier: 1);
                            end["reason"] = "shutdown";
                            end["bytesWritten"] = session.BytesWritten;
                            end["truncated"] = session.Capped || session.RollCount != 0;
                            end["rollCount"] = session.RollCount;
                            end["droppedAfterCap"] = session.CappedDrops;
                            end["drops"] = finalDrops.ToJson();
                            WritePerfEventLocked(session, end, isTerminal: true, out failureToReport, out _);
                        }
                    }
                }
                catch (Exception ex)
                {
                    failureToReport = session.DisableLocked(ex.GetType().Name);
                }
                finally
                {
                    session.Active = false;
                    StreamWriter w = session.Writer;
                    session.Writer = null;
                    if (w != null)
                    {
                        try { w.Close(); } catch { }
                    }
                    lock (session.QueueLock)
                    {
                        session.QueuedEvents.Clear();
                    }
                }
            }

            lock (_sessionControlLock)
            {
                if (ReferenceEquals(_currentSession, session))
                {
                    Volatile.Write(ref _currentSession, null);
                    PerfSessionWriteFailureForTests = null;
                }
                if (_perfSessionLifecycleEpoch == session.LifecycleEpoch)
                {
                    _perfSessionLifecycleActive = false;
                }
            }

            ReportPerfSessionDisabledUnlocked(failureToReport);
        }

        /// <summary>
        /// 由 DiagnosticsShutdown 在统一截止时间内调用（B06 + A-003 + A-005 + A-006）：
        /// 仅操作属于 closingEpoch 的 runner/session；超时后原子解绑且绝不获取旧 session.FileLock、
        /// 绝不 Flush/Close 被阻塞流、绝不做无界 Join，同时允许新会话在独立 FileLock 上立即重启。
        /// </summary>
        internal static bool CompleteAndDrainPerfWriter(long closingEpoch, long deadlineQpc, int originalBudgetMs)
        {
            PerfWriterRunner runner = null;
            PerfSessionState unboundSession = null;

            lock (_sessionControlLock)
            {
                if (_activeRunner != null && _activeRunner.LifecycleEpoch == closingEpoch)
                {
                    runner = _activeRunner;
                }
                if (runner == null && _currentSession != null && _currentSession.LifecycleEpoch == closingEpoch)
                {
                    unboundSession = _currentSession;
                }
            }

            if (runner == null)
            {
                // A-003 + A-006: 无后台 runner（例如 SetupPerfSession 失败或无绑定会话）：
                // 仅使用有界 TryEnter 关闭遗留流，并在 _sessionControlLock 内精确复位 closingEpoch 的生命周期标记
                if (unboundSession != null)
                {
                    int tryMs = Math.Min(50, DiagnosticsShutdown.RemainingMs(deadlineQpc));
                    bool lockTaken = false;
                    try
                    {
                        lockTaken = Monitor.TryEnter(unboundSession.FileLock, tryMs);
                        if (lockTaken)
                        {
                            unboundSession.DisableLocked("shutdown_unbound");
                        }
                        else
                        {
                            unboundSession.Abandoned = true;
                            unboundSession.Active = false;
                        }
                    }
                    finally
                    {
                        if (lockTaken) Monitor.Exit(unboundSession.FileLock);
                    }
                }

                lock (_sessionControlLock)
                {
                    if (unboundSession != null && ReferenceEquals(_currentSession, unboundSession))
                    {
                        Volatile.Write(ref _currentSession, null);
                        PerfSessionWriteFailureForTests = null;
                    }
                    if (_perfSessionLifecycleEpoch == closingEpoch)
                    {
                        _perfSessionLifecycleActive = false;
                    }
                }
                return true;
            }

            runner.BeginClose();
            int remainingMs = DiagnosticsShutdown.RemainingMs(deadlineQpc);
            bool drained = runner.WaitDone(remainingMs);

            if (drained)
            {
                lock (_sessionControlLock)
                {
                    if (ReferenceEquals(_activeRunner, runner))
                        Volatile.Write(ref _activeRunner, null);
                    // A-003: 若是 trace-only runner（SetupPerfSession 失败未绑定会话），同样精确清理本 epoch 生命周期标记
                    if (_perfSessionLifecycleEpoch == closingEpoch)
                    {
                        _perfSessionLifecycleActive = false;
                        if (_currentSession != null && _currentSession.LifecycleEpoch == closingEpoch)
                        {
                            Volatile.Write(ref _currentSession, null);
                            PerfSessionWriteFailureForTests = null;
                        }
                    }
                }
                return true;
            }

            // B06 + A-005 + A-006: 超时后仅原子解绑属于 closingEpoch 的 runner/session，
            // 绝不碰 session.FileLock，绝不 Flush/Close，绝不无界 Join，也不污染可能已启动的新 epoch
            runner.MarkAbandoned();
            PerfDropCountsSnapshot abandonedDrops = runner.SnapshotDrops();
            lock (_sessionControlLock)
            {
                if (ReferenceEquals(_activeRunner, runner))
                {
                    _lastCompletedDrops = abandonedDrops;
                    Volatile.Write(ref _activeRunner, null);
                }
                if (_currentSession != null && _currentSession.LifecycleEpoch == closingEpoch)
                {
                    _currentSession.Abandoned = true;
                    _currentSession.Active = false;
                    Volatile.Write(ref _currentSession, null);
                    PerfSessionWriteFailureForTests = null;
                }
                if (_perfSessionLifecycleEpoch == closingEpoch)
                {
                    _perfSessionLifecycleActive = false;
                }
            }

            try
            {
                Log("event=perf_shutdown_timeout budgetMs="
                    + originalBudgetMs.ToString(CultureInfo.InvariantCulture)
                    + " drops=" + abandonedDrops.Total.ToString(CultureInfo.InvariantCulture));
            }
            catch { }

            return false;
        }

        internal static event Action<string> OnLogLine;

        public static void Log(string message)
        {
            var tap = OnLogLine;
            if (tap != null) { try { tap(message); } catch { } }
            var s = _sink;
            if (s != null) { s(message); return; }

            string ts = DateTime.Now.ToString("HH:mm:ss.fff");
            string line = ts + " " + message;

            // 通道 1：文件（同步写入，AutoFlush）
            WriteToFile(line);

            // 通道 2：UI TextBox
            WriteToUi(line + Environment.NewLine);
        }

        private static void WriteToFile(string line)
        {
            if (_fileWriter == null) return;
            lock (_fileLock)
            {
                try
                {
                    _fileWriter.WriteLine(line);
                }
                catch { }
            }
        }

        private static void WriteToUi(string line)
        {
            if (_logBox == null || _form == null)
            {
                System.Diagnostics.Debug.Write(line);
                return;
            }

            if (_form.IsDisposed || _form.Disposing || _logBox.IsDisposed || _logBox.Disposing)
            {
                System.Diagnostics.Debug.Write(line);
                return;
            }

            if (!_form.IsHandleCreated || !_logBox.IsHandleCreated)
            {
                System.Diagnostics.Debug.Write(line);
                return;
            }

            if (_logBox.InvokeRequired)
            {
                try
                {
                    _logBox.BeginInvoke(new Action<string>(AppendText), line);
                }
                catch { }
            }
            else
            {
                AppendText(line);
            }
        }

        private static void AppendText(string line)
        {
            lock (_uiLock)
            {
                if (_logBox == null || _form == null) return;
                if (_form.IsDisposed || _form.Disposing || _logBox.IsDisposed || _logBox.Disposing) return;
                if (!_form.IsHandleCreated || !_logBox.IsHandleCreated) return;

                try
                {
                    if (_logBox.TextLength > 100000)
                    {
                        _logBox.Text = _logBox.Text.Substring(_logBox.TextLength - 50000);
                    }

                    _logBox.AppendText(line);
                }
                catch
                {
                    System.Diagnostics.Debug.Write(line);
                }
            }
        }

        /// <summary>关闭文件日志流。在进程退出前调用。</summary>
        public static void Shutdown()
        {
            long deadlineQpc = DiagnosticsShutdown.ComputeDeadlineQpc(1000);
            DiagnosticsShutdown.DrainAndClosePerfSession(deadlineQpc);
            lock (_fileLock)
            {
                if (_fileWriter != null)
                {
                    try
                    {
                        _fileWriter.Flush();
                        _fileWriter.Close();
                    }
                    catch { }
                    _fileWriter = null;
                }
            }
        }
    }
}
