// UiFreezeProbe — independent background probe for UI-thread watchdog stalls.
//
// This probe is strictly observational only. It never changes foreground focus,
// never calls PeekMessageW (avoiding inter-thread SendMessage dispatch), and never
// invokes any focus recovery path. It records watchdog stalls, hung windows,
// foreground vacuum, and dispatches a generation-bound single-flight Thread-2
// BeginInvoke queue probe during anomalies.

using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
using CF7Launcher.Guardian;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Diagnostic
{
    internal readonly struct WorldProbeState
    {
        internal readonly bool HasValue;
        internal readonly IntPtr SurfaceHwnd;
        internal readonly bool RecoveryCover;
        internal readonly bool RecoveryWaiting;
        internal readonly string RecoveryWaitReason;
        internal readonly double? RecoveryCoverAgeMs;
        internal readonly double? LastCompositorTickAgeMs;
        internal readonly bool RecoveryDemand;

        internal WorldProbeState(
            IntPtr surfaceHwnd,
            bool recoveryCover,
            bool recoveryWaiting,
            string recoveryWaitReason,
            double? recoveryCoverAgeMs = null,
            double? lastCompositorTickAgeMs = null,
            bool recoveryDemand = false)
        {
            HasValue = true;
            SurfaceHwnd = surfaceHwnd;
            RecoveryCover = recoveryCover;
            RecoveryWaiting = recoveryWaiting;
            RecoveryWaitReason = recoveryWaitReason;
            RecoveryCoverAgeMs = recoveryCoverAgeMs;
            LastCompositorTickAgeMs = lastCompositorTickAgeMs;
            RecoveryDemand = recoveryDemand;
        }
    }

    internal readonly struct SceneTransitionProbeState
    {
        internal readonly bool HasValue;
        internal readonly bool TransitionActive;
        internal readonly string TransitionPhase;
        internal readonly double? LastTransitionTimerTickAgeMs;

        internal SceneTransitionProbeState(
            bool transitionActive,
            string transitionPhase,
            double? lastTransitionTimerTickAgeMs)
        {
            HasValue = true;
            TransitionActive = transitionActive;
            TransitionPhase = transitionPhase;
            LastTransitionTimerTickAgeMs = lastTransitionTimerTickAgeMs;
        }
    }

    public sealed class UiFreezeProbe : IDisposable
    {
        [DllImport("user32.dll")]
        private static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool IsHungAppWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern uint GetQueueStatus(uint flags);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool GetUpdateRect(
            IntPtr hWnd,
            IntPtr lpRect,
            [MarshalAs(UnmanagedType.Bool)] bool bErase);

        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        private const uint QS_ALLINPUT = 0x04FF;

        private const int PollIntervalMs = 1000;
        private const int VacuumReportThresholdSec = 3;
        private const int VacuumReportIntervalSec = 10;
        private const int UiStaleThresholdMs = 2000;
        private const int UiStaleReportIntervalMs = 10000;
        private const int HungReportIntervalMs = 10000;

        private static readonly object _providerLock = new object();
        private static Func<WorldProbeState> _worldDiagnosticsProvider;
        private static Func<SceneTransitionProbeState> _sceneTransitionDiagnosticsProvider;
        private static Func<IntPtr> _webOverlayHwndProvider;

        private sealed class ProbeTicket
        {
            internal readonly long TicketId;
            internal readonly long Generation;
            internal readonly long PostedQpc;

            internal ProbeTicket(long ticketId, long generation, long postedQpc)
            {
                TicketId = ticketId;
                Generation = generation;
                PostedQpc = postedQpc;
            }
        }

        private sealed class ProviderRegistration : IDisposable
        {
            private Action _unregister;

            internal ProviderRegistration(Action unregister)
            {
                _unregister = unregister;
            }

            public void Dispose()
            {
                Action action = Interlocked.Exchange(ref _unregister, null);
                if (action != null)
                {
                    try { action(); }
                    catch { }
                }
            }
        }

        internal static IDisposable RegisterWorldDiagnostics(Func<WorldProbeState> provider)
        {
            if (provider == null) throw new ArgumentNullException(nameof(provider));
            lock (_providerLock)
            {
                _worldDiagnosticsProvider = provider;
            }
            return new ProviderRegistration(() =>
            {
                lock (_providerLock)
                {
                    if (ReferenceEquals(_worldDiagnosticsProvider, provider))
                        _worldDiagnosticsProvider = null;
                }
            });
        }

        internal static IDisposable RegisterSceneTransitionDiagnostics(Func<SceneTransitionProbeState> provider)
        {
            if (provider == null) throw new ArgumentNullException(nameof(provider));
            lock (_providerLock)
            {
                _sceneTransitionDiagnosticsProvider = provider;
            }
            return new ProviderRegistration(() =>
            {
                lock (_providerLock)
                {
                    if (ReferenceEquals(_sceneTransitionDiagnosticsProvider, provider))
                        _sceneTransitionDiagnosticsProvider = null;
                }
            });
        }

        internal static IDisposable RegisterWebOverlayHwnd(Func<IntPtr> provider)
        {
            if (provider == null) throw new ArgumentNullException(nameof(provider));
            lock (_providerLock)
            {
                _webOverlayHwndProvider = provider;
            }
            return new ProviderRegistration(() =>
            {
                lock (_providerLock)
                {
                    if (ReferenceEquals(_webOverlayHwndProvider, provider))
                        _webOverlayHwndProvider = null;
                }
            });
        }

        private readonly Func<IntPtr> _guardianHwndProvider;
        private readonly Func<IntPtr> _flashHwndProvider;
        private readonly Func<int> _lastWatchdogTickProvider;
        private readonly Func<bool> _isSuspendedProvider;
        private readonly Control _uiDispatcher;
        private readonly AppActivationState _activationState;
        private readonly Func<string> _sessionForegroundProvider;

        private readonly object _counterLock = new object();
        private readonly object _dispatcherHookLock = new object();
        private UiActivityCounters.CounterSnapshot _lastCounters;

        private Thread _thread;
        private volatile bool _stopRequested;
        private bool _disposed;
        private int _started;
        private bool _handleDestroyedSubscribed;
        private int _vacuumSeconds;
        private int _lastVacuumReportSecond;
        private int _lastUiStaleReportTick;
        private int _lastHungReportTick;
        private bool _lastGuardianHung;
        private bool _lastFlashHung;
        // 闪退诊断: 跟踪 stale 边界, 给出 enter / exit 配对日志, 方便算冻结总时长 + 对齐外部事件
        private bool _inStale;
        private int _staleEnterTick;
        private int _staleMaxAge;
        private IntPtr _staleEnterFg;

        // Generation-bound single-flight Thread-2 queue probe ticket state (ticket + postedQpc published atomically).
        private long _probeGeneration;
        private int _ticketSeq;
        private ProbeTicket _activeTicket;

        // Optional deterministic test seams (always null in production).
        internal Action<string, int, long, int, Func<JObject>, bool> EmitSinkForTests;
        internal Action<Action> PostToUiForTests;
        internal Func<long> QpcNowForTests;

        internal long ActiveTicketIdForTests => Volatile.Read(ref _activeTicket)?.TicketId ?? 0L;
        internal long ProbeGenerationForTests => Volatile.Read(ref _probeGeneration);

        public UiFreezeProbe(
            Func<IntPtr> guardianHwndProvider,
            Func<IntPtr> flashHwndProvider,
            Func<int> lastWatchdogTickProvider,
            Func<bool> isSuspendedProvider)
            : this(
                guardianHwndProvider,
                flashHwndProvider,
                lastWatchdogTickProvider,
                isSuspendedProvider,
                null,
                null,
                null)
        {
        }

        public UiFreezeProbe(
            Func<IntPtr> guardianHwndProvider,
            Func<IntPtr> flashHwndProvider,
            Func<int> lastWatchdogTickProvider,
            Func<bool> isSuspendedProvider,
            Control uiDispatcher,
            AppActivationState activationState,
            Func<string> sessionForegroundProvider)
        {
            _guardianHwndProvider = guardianHwndProvider;
            _flashHwndProvider = flashHwndProvider;
            _lastWatchdogTickProvider = lastWatchdogTickProvider;
            _isSuspendedProvider = isSuspendedProvider;
            _uiDispatcher = uiDispatcher;
            _activationState = activationState;
            _sessionForegroundProvider = sessionForegroundProvider;
            _lastCounters = UiActivityCounters.Snapshot();

            SubscribeDispatcherHandleDestroyed();
        }

        private void SubscribeDispatcherHandleDestroyed()
        {
            if (_uiDispatcher == null) return;
            lock (_dispatcherHookLock)
            {
                if (_disposed || _handleDestroyedSubscribed) return;
            }
            try
            {
                if (_uiDispatcher.IsDisposed || _uiDispatcher.Disposing) return;
                if (_uiDispatcher.InvokeRequired)
                {
                    if (_uiDispatcher.IsHandleCreated)
                    {
                        _uiDispatcher.BeginInvoke(new Action(AttachHandleDestroyedOnUiThread));
                    }
                }
                else
                {
                    AttachHandleDestroyedOnUiThread();
                }
            }
            catch (ObjectDisposedException) { }
            catch (InvalidOperationException) { }
        }

        private void AttachHandleDestroyedOnUiThread()
        {
            if (_uiDispatcher == null) return;
            lock (_dispatcherHookLock)
            {
                if (_disposed || _stopRequested || _handleDestroyedSubscribed) return;
                try
                {
                    if (_uiDispatcher.IsDisposed || _uiDispatcher.Disposing) return;
                    _uiDispatcher.HandleDestroyed += OnDispatcherHandleDestroyed;
                    _handleDestroyedSubscribed = true;
                }
                catch (ObjectDisposedException) { }
                catch (InvalidOperationException) { }
            }
        }

        private void UnsubscribeDispatcherHandleDestroyed()
        {
            if (_uiDispatcher == null) return;
            lock (_dispatcherHookLock)
            {
                if (!_handleDestroyedSubscribed) return;
            }
            try
            {
                if (_uiDispatcher.IsDisposed)
                {
                    lock (_dispatcherHookLock) _handleDestroyedSubscribed = false;
                    return;
                }
                if (_uiDispatcher.InvokeRequired)
                {
                    if (_uiDispatcher.IsHandleCreated)
                    {
                        _uiDispatcher.BeginInvoke(new Action(DetachHandleDestroyedOnUiThread));
                    }
                    else
                    {
                        DetachHandleDestroyedOnUiThread();
                    }
                }
                else
                {
                    DetachHandleDestroyedOnUiThread();
                }
            }
            catch (ObjectDisposedException)
            {
                lock (_dispatcherHookLock) _handleDestroyedSubscribed = false;
            }
            catch (InvalidOperationException)
            {
                lock (_dispatcherHookLock) _handleDestroyedSubscribed = false;
            }
        }

        private void DetachHandleDestroyedOnUiThread()
        {
            lock (_dispatcherHookLock)
            {
                if (!_handleDestroyedSubscribed) return;
                _handleDestroyedSubscribed = false;
                try
                {
                    if (_uiDispatcher != null && !_uiDispatcher.IsDisposed)
                        _uiDispatcher.HandleDestroyed -= OnDispatcherHandleDestroyed;
                }
                catch (ObjectDisposedException) { }
                catch (InvalidOperationException) { }
            }
        }

        private void OnDispatcherHandleDestroyed(object sender, EventArgs e)
        {
            InvalidateProbeGeneration();
        }

        private void InvalidateProbeGeneration()
        {
            Interlocked.Increment(ref _probeGeneration);
            Interlocked.Exchange(ref _activeTicket, null);
        }

        public void Start()
        {
            lock (_dispatcherHookLock)
            {
                if (_disposed) return;
            }
            if (Interlocked.Exchange(ref _started, 1) != 0) return;

            // 紧急刹车: 默认 ON, 仅在 env 显式置 "0"/"false" 时跳过后台线程启动。
            // 玩家版作为"黑匣子"永久保留——不暴露 toml 开关避免误关。
            // 触发条件示例: 怀疑探针自身在某机型与杀软 / 反作弊驱动交互不可预期时。
            if (IsDisabledByEnv())
            {
                LogManager.Log("[UIFreezeProbe] disabled by env CF7_DIAG_FOCUS_PROBE");
                return;
            }

            _stopRequested = false;
            InvalidateProbeGeneration();
            SubscribeDispatcherHandleDestroyed();
            lock (_counterLock)
            {
                _lastCounters = UiActivityCounters.Snapshot();
            }

            _thread = new Thread(Run);
            _thread.IsBackground = true;
            _thread.Name = "UIFreezeProbe";
            _thread.Start();
        }

        private static bool IsDisabledByEnv()
        {
            string v;
            try { v = Environment.GetEnvironmentVariable("CF7_DIAG_FOCUS_PROBE"); }
            catch { return false; }
            if (string.IsNullOrEmpty(v)) return false;
            v = v.Trim();
            return v == "0" || string.Equals(v, "false", StringComparison.OrdinalIgnoreCase)
                || string.Equals(v, "off", StringComparison.OrdinalIgnoreCase)
                || string.Equals(v, "no", StringComparison.OrdinalIgnoreCase);
        }

        public void Stop()
        {
            _stopRequested = true;
            InvalidateProbeGeneration();

            Thread t = _thread;
            _thread = null;
            if (t != null)
            {
                try
                {
                    if (!t.Join(1500))
                        t.Interrupt();
                }
                catch { }
            }
            Interlocked.Exchange(ref _started, 0);
        }

        public void Dispose()
        {
            lock (_dispatcherHookLock)
            {
                _disposed = true;
            }
            Stop();
            UnsubscribeDispatcherHandleDestroyed();
        }

        private long NowQpc()
        {
            Func<long> custom = QpcNowForTests;
            return custom != null ? custom() : Stopwatch.GetTimestamp();
        }

        private void Run()
        {
            LogManager.Log("[UIFreezeProbe] started interval=" + PollIntervalMs + "ms");
            while (!_stopRequested)
            {
                try
                {
                    Thread.Sleep(PollIntervalMs);
                    Sample();
                }
                catch (ThreadInterruptedException)
                {
                    return;
                }
                catch (Exception ex)
                {
                    LogManager.Log("[UIFreezeProbe] sample_failed " + ex.GetType().Name + ": " + ex.Message);
                }
            }
        }

        internal void SampleOnceForTests()
        {
            Sample();
        }

        private void Sample()
        {
            if (_isSuspendedProvider != null && _isSuspendedProvider())
            {
                ResetTransientState();
                return;
            }

            int lastWatchdogTick = (_lastWatchdogTickProvider != null)
                ? _lastWatchdogTickProvider()
                : 0;
            if (lastWatchdogTick == 0)
            {
                ResetTransientState();
                return;
            }

            int now = Environment.TickCount;
            int uiTickAge = ElapsedMs(lastWatchdogTick, now);
            IntPtr fg = GetForegroundWindow();
            bool needQueueProbe = false;

            if (fg == IntPtr.Zero)
            {
                _vacuumSeconds++;
                if (_vacuumSeconds >= VacuumReportThresholdSec
                    && (_lastVacuumReportSecond == 0
                        || _vacuumSeconds - _lastVacuumReportSecond >= VacuumReportIntervalSec))
                {
                    _lastVacuumReportSecond = _vacuumSeconds;
                    LogManager.Log("[UIFreezeProbe] vacuum_seen seconds=" + _vacuumSeconds
                        + " ui_tick_age=" + uiTickAge + "ms");
                    EmitBackgroundFreezeEvent("vacuum", uiTickAge, fg);
                }
            }
            else
            {
                _vacuumSeconds = 0;
                _lastVacuumReportSecond = 0;
            }

            IntPtr guardianHwnd = SafeHandle(_guardianHwndProvider);
            IntPtr flashHwnd = SafeHandle(_flashHwndProvider);
            bool guardianHung = IsHung(guardianHwnd);
            bool flashHung = IsHung(flashHwnd);
            if (guardianHung || flashHung)
            {
                bool hungChanged = guardianHung != _lastGuardianHung
                    || flashHung != _lastFlashHung;
                bool reportDue = _lastHungReportTick == 0
                    || ElapsedMs(_lastHungReportTick, now) >= HungReportIntervalMs;
                if (hungChanged || reportDue)
                {
                    _lastHungReportTick = now;
                    _lastGuardianHung = guardianHung;
                    _lastFlashHung = flashHung;
                    LogManager.Log("[UIFreezeProbe] hung_window flash=" + flashHung
                        + " guardian=" + guardianHung
                        + " flashHwnd=" + FormatHwnd(flashHwnd)
                        + " guardianHwnd=" + FormatHwnd(guardianHwnd));
                    EmitBackgroundFreezeEvent("hung_window", uiTickAge, fg);
                    FlightRecorderRing.Default.NotifyFreezeProbe("hung_window", uiTickAge);
                    needQueueProbe = true;
                }
            }
            else if (_lastGuardianHung || _lastFlashHung)
            {
                _lastGuardianHung = false;
                _lastFlashHung = false;
                // A019: Retire hung-only freeze episodes when hung state clears while heartbeat is healthy.
                if (!_inStale)
                    FlightRecorderRing.Default.NotifyFreezeProbe("hung_exit", uiTickAge);
            }

            if (uiTickAge > UiStaleThresholdMs)
            {
                if (!_inStale)
                {
                    // enter: 一次性事件, 标出冻结起点
                    _inStale = true;
                    _staleEnterTick = now;
                    _staleEnterFg = fg;
                    _staleMaxAge = uiTickAge;
                    LogManager.Log("[UIFreezeProbe] ui_stale_enter age=" + uiTickAge
                        + "ms fg=" + FormatHwnd(fg));
                    EmitBackgroundFreezeEvent("stale_enter", uiTickAge, fg);
                    FlightRecorderRing.Default.NotifyFreezeProbe("stale_enter", uiTickAge);
                }
                else
                {
                    if (uiTickAge > _staleMaxAge) _staleMaxAge = uiTickAge;
                }

                if (ShouldReport(ref _lastUiStaleReportTick, now, UiStaleReportIntervalMs))
                {
                    LogManager.Log("[UIFreezeProbe] ui_thread_stale age=" + uiTickAge
                        + "ms fg=" + FormatHwnd(fg));
                    EmitBackgroundFreezeEvent("stale_tick", uiTickAge, fg);
                    FlightRecorderRing.Default.NotifyFreezeProbe("stale_tick", uiTickAge);
                }

                needQueueProbe = true;
            }
            else if (_inStale)
            {
                // exit: 冻结期总时长 = 从 enter 到现在; 期间 max age = UI 线程最长一次没 tick 的间隔
                int frozenWallMs = ElapsedMs(_staleEnterTick, now);
                LogManager.Log("[UIFreezeProbe] ui_stale_exit wall=" + frozenWallMs
                    + "ms maxAge=" + _staleMaxAge
                    + "ms enterFg=" + FormatHwnd(_staleEnterFg)
                    + " exitFg=" + FormatHwnd(fg));
                EmitBackgroundFreezeEvent("stale_exit", uiTickAge, fg);
                FlightRecorderRing.Default.NotifyFreezeProbe("stale_exit", uiTickAge);
                _inStale = false;
                _staleEnterTick = 0;
                _staleMaxAge = 0;
                _staleEnterFg = IntPtr.Zero;
                _lastUiStaleReportTick = 0;  // 下次再 stale 立即 report, 不卡 10s 节流
            }

            if (needQueueProbe)
            {
                TryDispatchQueueProbe(uiTickAge);
            }
        }

        internal bool TryDispatchQueueProbeForTests(int uiTickAgeMs)
        {
            return TryDispatchQueueProbe(uiTickAgeMs);
        }

        private bool TryDispatchQueueProbe(int uiTickAge)
        {
            if (_stopRequested) return false;

            if (PostToUiForTests == null)
            {
                if (_uiDispatcher == null) return false;
                try
                {
                    if (_uiDispatcher.IsDisposed || _uiDispatcher.Disposing || !_uiDispatcher.IsHandleCreated)
                        return false;
                }
                catch (ObjectDisposedException)
                {
                    return false;
                }
            }

            ProbeTicket existing = Volatile.Read(ref _activeTicket);
            if (existing != null)
            {
                EmitPendingQueueProbe(existing, uiTickAge);
                return false;
            }

            long gen = Volatile.Read(ref _probeGeneration);
            uint seq = unchecked((uint)Interlocked.Increment(ref _ticketSeq));
            if (seq == 0)
                seq = unchecked((uint)Interlocked.Increment(ref _ticketSeq));
            long ticketId = ((gen & 0x7FFFFFFFL) << 32) | seq;
            if (ticketId == 0) ticketId = 1;

            var ticket = new ProbeTicket(ticketId, gen, NowQpc());
            ProbeTicket prior = Interlocked.CompareExchange(ref _activeTicket, ticket, null);
            if (prior != null)
            {
                EmitPendingQueueProbe(prior, uiTickAge);
                return false;
            }

            bool posted = false;
            Action callback = () => ExecuteQueueProbeOnUiThread(ticket, uiTickAge);
            try
            {
                if (PostToUiForTests != null)
                    PostToUiForTests(callback);
                else
                    _uiDispatcher.BeginInvoke(callback);
                posted = true;
                // If handle destruction or Stop() raced with posting, immediately clear the ticket.
                if (_stopRequested || Volatile.Read(ref _probeGeneration) != ticket.Generation)
                {
                    Interlocked.CompareExchange(ref _activeTicket, null, ticket);
                    return false;
                }
                return true;
            }
            catch (ObjectDisposedException)
            {
                return false;
            }
            catch (InvalidOperationException)
            {
                return false;
            }
            finally
            {
                if (!posted)
                    Interlocked.CompareExchange(ref _activeTicket, null, ticket);
            }
        }

        private void EmitPendingQueueProbe(ProbeTicket pendingTicket, int uiTickAge)
        {
            long nowQpc = NowQpc();
            double pendingMs = pendingTicket.PostedQpc > 0
                ? Math.Max(0.0, (nowQpc - pendingTicket.PostedQpc) * 1000.0 / Stopwatch.Frequency)
                : 0.0;

            IntPtr fg = GetForegroundWindow();
            uint fgPid = ReadForegroundPid(fg);
            bool fgOwnedByCore = fg != IntPtr.Zero && fgPid == (uint)Environment.ProcessId;
            string sessionFg = ReadSessionForegroundSafe();
            ReadActivationState(sessionFg, out bool? rawActive, out bool? presActive, out bool? minimized,
                out bool? inDebounce, out bool? sessionDrift, out bool? rawDrift);

            bool hasWorldState = TryReadWorldDiagnosticsSafe(out WorldProbeState worldState);
            bool hasTransitionState = TryReadSceneTransitionDiagnosticsSafe(out SceneTransitionProbeState transitionState);
            ReadCounterSnapshot(out UiActivityCounters.CounterSnapshot delta, out UiActivityCounters.CounterSnapshot total);

            EmitFreezeProbeEvent(
                phase: "queue_probe_pending",
                qpcTicks: nowQpc,
                tid: Environment.CurrentManagedThreadId,
                ticketId: pendingTicket.TicketId,
                uiTickAgeMs: uiTickAge,
                probeRttMs: null,
                probePendingMs: pendingMs,
                queueStatusHiWord: null,
                dirtyGuardian: null,
                dirtyWorld: null,
                dirtyWebOverlay: null,
                foregroundPid: fg != IntPtr.Zero ? (uint?)fgPid : null,
                foregroundOwnedByCore: fgOwnedByCore,
                sessionForegroundOwnership: sessionFg,
                rawAppActive: rawActive,
                presentationActive: presActive,
                minimized: minimized,
                inDeactivateDebounce: inDebounce,
                sessionDrift: sessionDrift,
                rawNotificationDrift: rawDrift,
                recoveryCover: hasWorldState ? (bool?)worldState.RecoveryCover : null,
                recoveryWaiting: hasWorldState ? (bool?)worldState.RecoveryWaiting : null,
                recoveryWaitReason: worldState.RecoveryWaitReason,
                recoveryCoverAgeMs: hasWorldState ? worldState.RecoveryCoverAgeMs : null,
                lastCompositorTickAgeMs: hasWorldState ? worldState.LastCompositorTickAgeMs : null,
                recoveryDemand: hasWorldState ? (bool?)worldState.RecoveryDemand : null,
                transitionActive: hasTransitionState ? (bool?)transitionState.TransitionActive : null,
                transitionPhase: hasTransitionState ? transitionState.TransitionPhase : null,
                lastTransitionTimerTickAgeMs: hasTransitionState ? transitionState.LastTransitionTimerTickAgeMs : null,
                counterDelta: delta,
                counterTotal: total);

            FlightRecorderRing.Default.NotifyFreezeProbe("queue_probe_pending", uiTickAge);
        }

        private void ExecuteQueueProbeOnUiThread(ProbeTicket ticket, int uiTickAge)
        {
            try
            {
                if (_stopRequested
                    || Volatile.Read(ref _probeGeneration) != ticket.Generation
                    || !ReferenceEquals(Volatile.Read(ref _activeTicket), ticket))
                    return;

                long nowQpc = NowQpc();
                double rttMs = Math.Max(0.0, (nowQpc - ticket.PostedQpc) * 1000.0 / Stopwatch.Frequency);
                // HIWORD(GetQueueStatus) reports currently queued message categories on Thread 2
                // without dispatching inter-thread SendMessage (no PeekMessageW in passive tier).
                uint qsHi = (GetQueueStatus(QS_ALLINPUT) >> 16) & 0xFFFF;

                IntPtr guardianHwnd = SafeHandle(_guardianHwndProvider);
                bool hasWorldState = TryReadWorldDiagnosticsSafe(out WorldProbeState worldState);
                bool hasTransitionState = TryReadSceneTransitionDiagnosticsSafe(out SceneTransitionProbeState transitionState);
                IntPtr webOverlayHwnd = ReadWebOverlayHwndSafe();

                bool? dirtyGuardian = ReadDirtyRectSafe(guardianHwnd);
                bool? dirtyWorld = ReadDirtyRectSafe(worldState.SurfaceHwnd);
                bool? dirtyWebOverlay = ReadDirtyRectSafe(webOverlayHwnd);

                IntPtr fg = GetForegroundWindow();
                uint fgPid = ReadForegroundPid(fg);
                bool fgOwnedByCore = fg != IntPtr.Zero && fgPid == (uint)Environment.ProcessId;
                string sessionFg = ReadSessionForegroundSafe();
                ReadActivationState(sessionFg, out bool? rawActive, out bool? presActive, out bool? minimized,
                    out bool? inDebounce, out bool? sessionDrift, out bool? rawDrift);

                ReadCounterSnapshot(out UiActivityCounters.CounterSnapshot delta, out UiActivityCounters.CounterSnapshot total);

                // Strictly async-only emission: never flush synchronous disk logs on Thread 2.
                EmitFreezeProbeEvent(
                    phase: "queue_probe",
                    qpcTicks: nowQpc,
                    tid: Environment.CurrentManagedThreadId,
                    ticketId: ticket.TicketId,
                    uiTickAgeMs: uiTickAge,
                    probeRttMs: rttMs,
                    probePendingMs: null,
                    queueStatusHiWord: qsHi,
                    dirtyGuardian: dirtyGuardian,
                    dirtyWorld: dirtyWorld,
                    dirtyWebOverlay: dirtyWebOverlay,
                    foregroundPid: fg != IntPtr.Zero ? (uint?)fgPid : null,
                    foregroundOwnedByCore: fgOwnedByCore,
                    sessionForegroundOwnership: sessionFg,
                    rawAppActive: rawActive,
                    presentationActive: presActive,
                    minimized: minimized,
                    inDeactivateDebounce: inDebounce,
                    sessionDrift: sessionDrift,
                    rawNotificationDrift: rawDrift,
                    recoveryCover: hasWorldState ? (bool?)worldState.RecoveryCover : null,
                    recoveryWaiting: hasWorldState ? (bool?)worldState.RecoveryWaiting : null,
                    recoveryWaitReason: worldState.RecoveryWaitReason,
                    recoveryCoverAgeMs: hasWorldState ? worldState.RecoveryCoverAgeMs : null,
                    lastCompositorTickAgeMs: hasWorldState ? worldState.LastCompositorTickAgeMs : null,
                    recoveryDemand: hasWorldState ? (bool?)worldState.RecoveryDemand : null,
                    transitionActive: hasTransitionState ? (bool?)transitionState.TransitionActive : null,
                    transitionPhase: hasTransitionState ? transitionState.TransitionPhase : null,
                    lastTransitionTimerTickAgeMs: hasTransitionState ? transitionState.LastTransitionTimerTickAgeMs : null,
                    counterDelta: delta,
                    counterTotal: total);
            }
            catch
            {
                // Strictly observational: never throw on UI thread.
            }
            finally
            {
                Interlocked.CompareExchange(ref _activeTicket, null, ticket);
            }
        }

        private void EmitBackgroundFreezeEvent(string phase, int uiTickAge, IntPtr fg)
        {
            long nowQpc = NowQpc();
            uint fgPid = ReadForegroundPid(fg);
            bool fgOwnedByCore = fg != IntPtr.Zero && fgPid == (uint)Environment.ProcessId;
            string sessionFg = ReadSessionForegroundSafe();
            ReadActivationState(sessionFg, out bool? rawActive, out bool? presActive, out bool? minimized,
                out bool? inDebounce, out bool? sessionDrift, out bool? rawDrift);

            bool hasWorldState = TryReadWorldDiagnosticsSafe(out WorldProbeState worldState);
            bool hasTransitionState = TryReadSceneTransitionDiagnosticsSafe(out SceneTransitionProbeState transitionState);
            ReadCounterSnapshot(out UiActivityCounters.CounterSnapshot delta, out UiActivityCounters.CounterSnapshot total);

            EmitFreezeProbeEvent(
                phase: phase,
                qpcTicks: nowQpc,
                tid: Environment.CurrentManagedThreadId,
                ticketId: null,
                uiTickAgeMs: uiTickAge,
                probeRttMs: null,
                probePendingMs: null,
                queueStatusHiWord: null,
                dirtyGuardian: null,
                dirtyWorld: null,
                dirtyWebOverlay: null,
                foregroundPid: fg != IntPtr.Zero ? (uint?)fgPid : null,
                foregroundOwnedByCore: fgOwnedByCore,
                sessionForegroundOwnership: sessionFg,
                rawAppActive: rawActive,
                presentationActive: presActive,
                minimized: minimized,
                inDeactivateDebounce: inDebounce,
                sessionDrift: sessionDrift,
                rawNotificationDrift: rawDrift,
                recoveryCover: hasWorldState ? (bool?)worldState.RecoveryCover : null,
                recoveryWaiting: hasWorldState ? (bool?)worldState.RecoveryWaiting : null,
                recoveryWaitReason: worldState.RecoveryWaitReason,
                recoveryCoverAgeMs: hasWorldState ? worldState.RecoveryCoverAgeMs : null,
                lastCompositorTickAgeMs: hasWorldState ? worldState.LastCompositorTickAgeMs : null,
                recoveryDemand: hasWorldState ? (bool?)worldState.RecoveryDemand : null,
                transitionActive: hasTransitionState ? (bool?)transitionState.TransitionActive : null,
                transitionPhase: hasTransitionState ? transitionState.TransitionPhase : null,
                lastTransitionTimerTickAgeMs: hasTransitionState ? transitionState.LastTransitionTimerTickAgeMs : null,
                counterDelta: delta,
                counterTotal: total);
        }

        private static JToken FormatOptionalMs(double? value)
        {
            if (!value.HasValue || !double.IsFinite(value.Value))
                return JValue.CreateNull();
            return Math.Round(Math.Max(0.0, value.Value), 3);
        }

        private void EmitFreezeProbeEvent(
            string phase,
            long qpcTicks,
            int tid,
            long? ticketId,
            int uiTickAgeMs,
            double? probeRttMs,
            double? probePendingMs,
            uint? queueStatusHiWord,
            bool? dirtyGuardian,
            bool? dirtyWorld,
            bool? dirtyWebOverlay,
            uint? foregroundPid,
            bool? foregroundOwnedByCore,
            string sessionForegroundOwnership,
            bool? rawAppActive,
            bool? presentationActive,
            bool? minimized,
            bool? inDeactivateDebounce,
            bool? sessionDrift,
            bool? rawNotificationDrift,
            bool? recoveryCover,
            bool? recoveryWaiting,
            string recoveryWaitReason,
            double? recoveryCoverAgeMs,
            double? lastCompositorTickAgeMs,
            bool? recoveryDemand,
            bool? transitionActive,
            string transitionPhase,
            double? lastTransitionTimerTickAgeMs,
            UiActivityCounters.CounterSnapshot counterDelta,
            UiActivityCounters.CounterSnapshot counterTotal)
        {
            Func<JObject> buildPayload = () => new JObject
            {
                ["phase"] = phase,
                ["ticketId"] = ticketId.HasValue ? (JToken)ticketId.Value : JValue.CreateNull(),
                ["uiTickAgeMs"] = uiTickAgeMs,
                ["probeRttMs"] = probeRttMs.HasValue ? (JToken)Math.Round(probeRttMs.Value, 3) : JValue.CreateNull(),
                ["probePendingMs"] = probePendingMs.HasValue ? (JToken)Math.Round(probePendingMs.Value, 3) : JValue.CreateNull(),
                ["queueStatusHiWord"] = queueStatusHiWord.HasValue ? (JToken)queueStatusHiWord.Value : JValue.CreateNull(),
                ["dirtyGuardian"] = dirtyGuardian.HasValue ? (JToken)dirtyGuardian.Value : JValue.CreateNull(),
                ["dirtyWorld"] = dirtyWorld.HasValue ? (JToken)dirtyWorld.Value : JValue.CreateNull(),
                ["dirtyWebOverlay"] = dirtyWebOverlay.HasValue ? (JToken)dirtyWebOverlay.Value : JValue.CreateNull(),
                ["foregroundPid"] = foregroundPid.HasValue ? (JToken)foregroundPid.Value : JValue.CreateNull(),
                ["foregroundOwnedByCore"] = foregroundOwnedByCore.HasValue ? (JToken)foregroundOwnedByCore.Value : JValue.CreateNull(),
                ["sessionForegroundOwnership"] = sessionForegroundOwnership ?? "Unknown",
                ["rawAppActive"] = rawAppActive.HasValue ? (JToken)rawAppActive.Value : JValue.CreateNull(),
                ["presentationActive"] = presentationActive.HasValue ? (JToken)presentationActive.Value : JValue.CreateNull(),
                ["minimized"] = minimized.HasValue ? (JToken)minimized.Value : JValue.CreateNull(),
                ["inDeactivateDebounce"] = inDeactivateDebounce.HasValue ? (JToken)inDeactivateDebounce.Value : JValue.CreateNull(),
                ["sessionDrift"] = sessionDrift.HasValue ? (JToken)sessionDrift.Value : JValue.CreateNull(),
                ["rawNotificationDrift"] = rawNotificationDrift.HasValue ? (JToken)rawNotificationDrift.Value : JValue.CreateNull(),
                ["recoveryCover"] = recoveryCover.HasValue ? (JToken)recoveryCover.Value : JValue.CreateNull(),
                ["recoveryWaiting"] = recoveryWaiting.HasValue ? (JToken)recoveryWaiting.Value : JValue.CreateNull(),
                ["recoveryWaitReason"] = recoveryWaitReason != null ? (JToken)recoveryWaitReason : JValue.CreateNull(),
                ["recoveryCoverAgeMs"] = FormatOptionalMs(recoveryCoverAgeMs),
                ["lastCompositorTickAgeMs"] = FormatOptionalMs(lastCompositorTickAgeMs),
                ["recoveryDemand"] = recoveryDemand.HasValue ? (JToken)recoveryDemand.Value : JValue.CreateNull(),
                ["transitionActive"] = transitionActive.HasValue ? (JToken)transitionActive.Value : JValue.CreateNull(),
                ["transitionPhase"] = transitionPhase != null ? (JToken)transitionPhase : JValue.CreateNull(),
                ["lastTransitionTimerTickAgeMs"] = FormatOptionalMs(lastTransitionTimerTickAgeMs),
                ["silentCounters"] = new JObject
                {
                    ["delta"] = counterDelta.ToJson(),
                    ["total"] = counterTotal.ToJson()
                }
            };

            try
            {
                Action<string, int, long, int, Func<JObject>, bool> sink = EmitSinkForTests;
                if (sink != null)
                    sink("freeze_probe", 2, qpcTicks, tid, buildPayload, true);
                else
                    LogManager.EnqueuePerfEvent("freeze_probe", 2, qpcTicks, tid, buildPayload, highPriority: true);
            }
            catch
            {
                // Telemetry failure must never impact probe or UI thread.
            }
        }

        internal static bool IsSessionOwnedForeground(string sessionFg)
        {
            return sessionFg == "Session"
                || sessionFg == "Core"
                || sessionFg == "Flash"
                || sessionFg == "Owned"
                || sessionFg == "Launcher"
                || sessionFg == "Game";
        }

        internal static void ComputeActivationDrift(
            string sessionFg,
            bool rawAppActive,
            bool presentationActive,
            out bool sessionDrift,
            out bool rawNotificationDrift)
        {
            if (string.IsNullOrEmpty(sessionFg) || sessionFg == "Unknown")
            {
                sessionDrift = false;
                rawNotificationDrift = false;
                return;
            }

            bool sessionOwnedFg = IsSessionOwnedForeground(sessionFg);
            bool inDeactivateDebounce = !rawAppActive && presentationActive;
            sessionDrift = !inDeactivateDebounce && (sessionOwnedFg != presentationActive);
            rawNotificationDrift = sessionOwnedFg != rawAppActive;
        }

        private void ReadActivationState(
            string sessionFg,
            out bool? rawAppActive,
            out bool? presentationActive,
            out bool? minimized,
            out bool? inDeactivateDebounce,
            out bool? sessionDrift,
            out bool? rawNotificationDrift)
        {
            if (_activationState == null)
            {
                rawAppActive = null;
                presentationActive = null;
                minimized = null;
                inDeactivateDebounce = null;
                sessionDrift = null;
                rawNotificationDrift = null;
                return;
            }

            bool raw = _activationState.RawAppActive;
            bool pres = _activationState.IsAppActive;
            bool min = _activationState.IsMinimized;
            rawAppActive = raw;
            presentationActive = pres;
            minimized = min;
            inDeactivateDebounce = !raw && pres;

            ComputeActivationDrift(sessionFg, raw, pres, out bool sd, out bool rnd);
            sessionDrift = sd;
            rawNotificationDrift = rnd;
        }

        private void ReadCounterSnapshot(
            out UiActivityCounters.CounterSnapshot delta,
            out UiActivityCounters.CounterSnapshot total)
        {
            // A016: Capture snapshot inside _counterLock so concurrent UI/background readers
            // always observe strictly monotonic snapshots and non-negative deltas.
            lock (_counterLock)
            {
                total = UiActivityCounters.Snapshot();
                delta = total.DeltaSince(_lastCounters);
                _lastCounters = total;
            }
        }

        private string ReadSessionForegroundSafe()
        {
            if (_sessionForegroundProvider == null) return "Unknown";
            try
            {
                string value = _sessionForegroundProvider();
                return string.IsNullOrEmpty(value) ? "Unknown" : value;
            }
            catch
            {
                return "Unknown";
            }
        }

        internal static WorldProbeState ReadWorldDiagnosticsSafe()
        {
            return TryReadWorldDiagnosticsSafe(out WorldProbeState state) ? state : default;
        }

        internal static bool TryReadWorldDiagnosticsSafe(out WorldProbeState state)
        {
            Func<WorldProbeState> provider;
            lock (_providerLock)
            {
                provider = _worldDiagnosticsProvider;
            }
            if (provider == null)
            {
                state = default;
                return false;
            }
            try
            {
                state = provider();
                if (!state.HasValue)
                {
                    state = default;
                    return false;
                }
                return true;
            }
            catch
            {
                state = default;
                return false;
            }
        }

        internal static SceneTransitionProbeState ReadSceneTransitionDiagnosticsSafe()
        {
            return TryReadSceneTransitionDiagnosticsSafe(out SceneTransitionProbeState state) ? state : default;
        }

        internal static bool TryReadSceneTransitionDiagnosticsSafe(out SceneTransitionProbeState state)
        {
            Func<SceneTransitionProbeState> provider;
            lock (_providerLock)
            {
                provider = _sceneTransitionDiagnosticsProvider;
            }
            if (provider == null)
            {
                state = default;
                return false;
            }
            try
            {
                state = provider();
                if (!state.HasValue)
                {
                    state = default;
                    return false;
                }
                return true;
            }
            catch
            {
                state = default;
                return false;
            }
        }

        internal static IntPtr ReadWebOverlayHwndSafe()
        {
            Func<IntPtr> provider;
            lock (_providerLock)
            {
                provider = _webOverlayHwndProvider;
            }
            if (provider == null) return IntPtr.Zero;
            try { return provider(); }
            catch { return IntPtr.Zero; }
        }

        private static bool? ReadDirtyRectSafe(IntPtr hWnd)
        {
            if (hWnd == IntPtr.Zero) return null;
            try { return GetUpdateRect(hWnd, IntPtr.Zero, false); }
            catch { return null; }
        }

        private static uint ReadForegroundPid(IntPtr fg)
        {
            if (fg == IntPtr.Zero) return 0;
            try
            {
                uint pid = 0;
                GetWindowThreadProcessId(fg, out pid);
                return pid;
            }
            catch
            {
                return 0;
            }
        }

        private void ResetTransientState()
        {
            bool wasHung = _lastGuardianHung || _lastFlashHung;
            bool wasStale = _inStale;
            _vacuumSeconds = 0;
            _lastVacuumReportSecond = 0;
            _lastGuardianHung = false;
            _lastFlashHung = false;
            // suspend / watchdog 未就绪期间, stale 状态强制重置
            // (suspended 复原后才重新进入 stale 边界跟踪, 避免 enter 后无 exit)
            _inStale = false;
            _staleEnterTick = 0;
            _staleMaxAge = 0;
            _staleEnterFg = IntPtr.Zero;
            if (wasStale || wasHung)
                FlightRecorderRing.Default.NotifyFreezeProbe(wasStale ? "stale_exit" : "hung_exit", 0);
        }

        private static bool IsHung(IntPtr hWnd)
        {
            if (hWnd == IntPtr.Zero) return false;
            try { return IsHungAppWindow(hWnd); }
            catch { return false; }
        }

        private static IntPtr SafeHandle(Func<IntPtr> provider)
        {
            if (provider == null) return IntPtr.Zero;
            try { return provider(); }
            catch { return IntPtr.Zero; }
        }

        private static bool ShouldReport(ref int lastReportTick, int now, int intervalMs)
        {
            if (lastReportTick == 0 || ElapsedMs(lastReportTick, now) >= intervalMs)
            {
                lastReportTick = now;
                return true;
            }
            return false;
        }

        private static int ElapsedMs(int startTick, int nowTick)
        {
            int elapsed = unchecked(nowTick - startTick);
            return elapsed < 0 ? int.MaxValue : elapsed;
        }

        private static string FormatHwnd(IntPtr hWnd)
        {
            return "0x" + hWnd.ToInt64().ToString("X");
        }
    }
}
