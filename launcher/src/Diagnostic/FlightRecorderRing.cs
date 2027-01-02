using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using CF7Launcher.Guardian;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Diagnostic
{
    /// <summary>
    /// Tier 2 pre-allocated 512-slot flight recorder ring with route-aware anomaly auto-dump.
    /// Zero allocations on hot recording paths; all serialization and emission occur outside the leaf lock.
    /// Kill-switch: CF7_PERF_TRIGGER=0|false|off|no disables recording and auto-dump (default ON).
    /// </summary>
    internal sealed class FlightRecorderRing
    {
        internal const double UiStallThresholdMs = 250.0;
        internal const double WatchdogStallThresholdMs = 850.0;
        internal const double WgcCompositorSpikeThresholdMs = 100.0;
        internal const double WgcCompositorGapThresholdMs = 150.0;
        internal const double VisualOnlyCompositorThresholdMs = 400.0;
        internal const double As2SpikeThresholdMs = 150.0;
        internal const double DumpCooldownMs = 10_000.0;
        internal const int MaxDumpsPerSession = 20;

        internal const int Capacity = 512;
        internal const double RequestedWindowSec = 15.0;

        private const int KindUiTick = 1;
        private const int KindWatchdogTick = 2;
        private const int KindCompositorSample = 3;
        private const int KindAs2Sample = 4;
        private const int KindPanelState = 5;
        private const int KindFreezeProbe = 6;

        private const int EpisodeUiStall = 0;
        private const int EpisodeCompositorSpike = 1;
        private const int EpisodeCompositorGap = 2;
        private const int EpisodeAs2Spike = 3;
        private const int EpisodeFreezeProbe = 4;
        private const int EpisodeOther = 5;
        private const int EpisodeSlotCount = 6;

        [StructLayout(LayoutKind.Sequential)]
        private struct FlightEntry
        {
            public double TMs;
            public int Kind;
            public int Scene;
            public float A;
            public float B;
            public float C;
            public int Flags;
        }

        private struct EpisodeState
        {
            public bool Active;
            public double LastDumpedValueMs;
        }

        internal static FlightRecorderRing Default { get; } = new FlightRecorderRing();

        private readonly object _ringLock = new object();
        private readonly FlightEntry[] _ring = new FlightEntry[Capacity];
        private readonly EpisodeState[] _episodes = new EpisodeState[EpisodeSlotCount];
        private readonly bool _enabled;
        private readonly Func<long> _qpcNow;
        private readonly long _qpcFreq;
        private readonly bool _usesCustomClock;
        private readonly Action<string, int, long, int, Func<JObject>, bool> _emitSink;

        private int _head;
        private int _count;
        private long _overwrittenCount;
        private int _dumpCount;
        private int _suppressedDumpCount;
        private bool _hasDumpedOnce;
        private long _lastDumpQpc;
        private double _lastCompositorGapMs;
        private bool _hasCompositorGapBaseline = true;

        internal FlightRecorderRing(
            bool? enabledOverride = null,
            Func<long> qpcNow = null,
            long? qpcFreq = null,
            Action<string, int, long, int, Func<JObject>, bool> emitSink = null)
        {
            _enabled = enabledOverride ?? IsEnabledByEnv();
            _usesCustomClock = qpcNow != null || qpcFreq != null;
            _qpcNow = qpcNow ?? Stopwatch.GetTimestamp;
            _qpcFreq = (qpcFreq.HasValue && qpcFreq.Value > 0) ? qpcFreq.Value : Stopwatch.Frequency;
            _emitSink = emitSink ?? DefaultEmitSink;
        }

        internal bool Enabled => _enabled;

        internal int DumpCount
        {
            get { lock (_ringLock) return _dumpCount; }
        }

        internal int SuppressedDumpCount
        {
            get { lock (_ringLock) return _suppressedDumpCount; }
        }

        internal static bool IsEnabledByEnv()
        {
            string value;
            try { value = Environment.GetEnvironmentVariable("CF7_PERF_TRIGGER"); }
            catch { return true; }
            return ParseEnabledEnvValue(value);
        }

        internal static bool ParseEnabledEnvValue(string value)
        {
            if (string.IsNullOrWhiteSpace(value)) return true;
            string v = value.Trim();
            if (v == "0"
                || string.Equals(v, "false", StringComparison.OrdinalIgnoreCase)
                || string.Equals(v, "off", StringComparison.OrdinalIgnoreCase)
                || string.Equals(v, "no", StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }
            return true;
        }

        private static void DefaultEmitSink(
            string eventName,
            int tier,
            long qpcTicks,
            int tid,
            Func<JObject> buildPayload,
            bool highPriority)
        {
            LogManager.EnqueuePerfEvent(eventName, tier, qpcTicks, tid, buildPayload, highPriority);
        }

        private double ComputeTimestampMs(long qpcTicks)
        {
            if (!_usesCustomClock)
                return ProfileSession.ElapsedFromOriginMs(qpcTicks);
            return qpcTicks * 1000.0 / _qpcFreq;
        }

        private void AppendLocked(long qpcTicks, int kind, int scene, float a, float b, float c, int flags)
        {
            _ring[_head] = new FlightEntry
            {
                TMs = ComputeTimestampMs(qpcTicks),
                Kind = kind,
                Scene = scene,
                A = a,
                B = b,
                C = c,
                Flags = flags
            };
            _head = (_head + 1) % Capacity;
            if (_count < Capacity)
                _count++;
            else
                _overwrittenCount++;
        }

        internal void RecordUiTick(double tickDeltaMs, int scene = 0, int flags = 0, bool eligible = true)
        {
            if (!_enabled || !double.IsFinite(tickDeltaMs) || tickDeltaMs < 0) return;

            long nowQpc;
            bool shouldTrigger = false;
            lock (_ringLock)
            {
                nowQpc = _qpcNow();
                AppendLocked(nowQpc, KindUiTick, scene, (float)tickDeltaMs, 0f, 0f, flags | (eligible ? 1 : 0));
                if (!eligible || tickDeltaMs < UiStallThresholdMs)
                {
                    _episodes[EpisodeUiStall].Active = false;
                    _episodes[EpisodeUiStall].LastDumpedValueMs = 0;
                }
                else
                {
                    shouldTrigger = true;
                }
            }

            if (shouldTrigger)
                TryTriggerDumpInternal("ui_stall", tickDeltaMs, UiStallThresholdMs, nowQpc, out _);
        }

        internal void RecordWatchdogTick(double tickDeltaMs, bool eligible = true)
        {
            if (!_enabled || !double.IsFinite(tickDeltaMs) || tickDeltaMs < 0) return;

            long nowQpc;
            bool shouldTrigger = false;
            lock (_ringLock)
            {
                nowQpc = _qpcNow();
                AppendLocked(nowQpc, KindWatchdogTick, 0, (float)tickDeltaMs, 0f, 0f, eligible ? 1 : 0);
                if (!eligible || tickDeltaMs <= WatchdogStallThresholdMs)
                {
                    _episodes[EpisodeUiStall].Active = false;
                    _episodes[EpisodeUiStall].LastDumpedValueMs = 0;
                }
                else
                {
                    shouldTrigger = true;
                }
            }

            if (shouldTrigger)
                TryTriggerDumpInternal("ui_stall", tickDeltaMs, WatchdogStallThresholdMs, nowQpc, out _);
        }

        internal void RecordCompositorSample(
            double intervalMaxMs,
            double submitP95Ms,
            double presentP95Ms,
            double longestNoNewWorldMs,
            int scene,
            string route,
            bool presentedSerialChanged,
            bool eligibleForTrigger)
        {
            if (!_enabled) return;

            double safeIntervalMax = double.IsFinite(intervalMaxMs) && intervalMaxMs >= 0 ? intervalMaxMs : 0.0;
            double safePresentP95 = double.IsFinite(presentP95Ms) && presentP95Ms >= 0 ? presentP95Ms : 0.0;
            double safeLongestGap = double.IsFinite(longestNoNewWorldMs) && longestNoNewWorldMs >= 0 ? longestNoNewWorldMs : 0.0;

            bool isVisualOnly = string.Equals(route, "visual_only", StringComparison.OrdinalIgnoreCase);
            bool isGpuWorld = string.Equals(route, "gpu_world", StringComparison.OrdinalIgnoreCase);
            // Both direct sources may redraw an unchanged stage only once per 250 ms.
            // This affects automatic dumps only. Keep every raw gap and interval.
            bool sparseRefresh = isVisualOnly || isGpuWorld;
            double spikeThreshold = sparseRefresh ? VisualOnlyCompositorThresholdMs : WgcCompositorSpikeThresholdMs;
            double gapThreshold = sparseRefresh ? VisualOnlyCompositorThresholdMs : WgcCompositorGapThresholdMs;

            int flags = (isVisualOnly ? 1 : 0)
                | (presentedSerialChanged ? 2 : 0)
                | (eligibleForTrigger ? 4 : 0)
                | (isGpuWorld ? 8 : 0);

            long nowQpc;
            bool triggerGap = false;
            bool triggerSpike = false;

            lock (_ringLock)
            {
                nowQpc = _qpcNow();
                // Always record the raw compositor sample regardless of trigger eligibility.
                AppendLocked(
                    nowQpc,
                    KindCompositorSample,
                    scene,
                    (float)safeIntervalMax,
                    (float)safeLongestGap,
                    (float)safePresentP95,
                    flags);

                if (!eligibleForTrigger)
                {
                    _hasCompositorGapBaseline = false;
                    _lastCompositorGapMs = 0.0;
                    _episodes[EpisodeCompositorGap].Active = false;
                    _episodes[EpisodeCompositorGap].LastDumpedValueMs = 0;
                    _episodes[EpisodeCompositorSpike].Active = false;
                    _episodes[EpisodeCompositorSpike].LastDumpedValueMs = 0;
                    return;
                }

                // A018: On re-entering eligibility after a pause/minimize, establish a fresh baseline
                // so a stale carried-over gap with presentedSerialChanged=false does not false-trigger.
                bool gapIncreased;
                if (!_hasCompositorGapBaseline)
                {
                    _hasCompositorGapBaseline = true;
                    _lastCompositorGapMs = safeLongestGap;
                    gapIncreased = false;
                }
                else
                {
                    gapIncreased = safeLongestGap > _lastCompositorGapMs + 0.001;
                    _lastCompositorGapMs = safeLongestGap;
                }

                if (safeLongestGap < gapThreshold)
                {
                    _episodes[EpisodeCompositorGap].Active = false;
                    _episodes[EpisodeCompositorGap].LastDumpedValueMs = 0;
                }
                else if (presentedSerialChanged || gapIncreased)
                {
                    triggerGap = true;
                }

                if (presentedSerialChanged)
                {
                    if (safeIntervalMax < spikeThreshold)
                    {
                        _episodes[EpisodeCompositorSpike].Active = false;
                        _episodes[EpisodeCompositorSpike].LastDumpedValueMs = 0;
                    }
                    else
                    {
                        triggerSpike = true;
                    }
                }
            }

            bool gapDumped = false;
            bool gapBlockedByCooldownOrCap = false;
            if (triggerGap)
                gapDumped = TryTriggerDumpInternal("compositor_gap", safeLongestGap, gapThreshold, nowQpc, out gapBlockedByCooldownOrCap);
            if (!gapDumped && !gapBlockedByCooldownOrCap && triggerSpike)
                TryTriggerDumpInternal("compositor_spike", safeIntervalMax, spikeThreshold, nowQpc, out _);
        }

        internal void RecordAs2Sample(int scene, double fps, int maxFrameMs, int longFrames, bool admitted)
        {
            if (!_enabled) return;

            double safeFps = double.IsFinite(fps) && fps >= 0 ? fps : 0.0;
            int safeMax = maxFrameMs > 0 ? maxFrameMs : 0;
            int safeLong = longFrames > 0 ? longFrames : 0;

            long nowQpc;
            bool shouldTrigger = false;
            lock (_ringLock)
            {
                nowQpc = _qpcNow();
                AppendLocked(nowQpc, KindAs2Sample, scene, (float)safeFps, safeMax, safeLong, admitted ? 1 : 0);
                if (!admitted || safeMax < As2SpikeThresholdMs)
                {
                    _episodes[EpisodeAs2Spike].Active = false;
                    _episodes[EpisodeAs2Spike].LastDumpedValueMs = 0;
                }
                else
                {
                    shouldTrigger = true;
                }
            }

            if (shouldTrigger)
                TryTriggerDumpInternal("as2_spike", safeMax, As2SpikeThresholdMs, nowQpc, out _);
        }

        internal void RecordPanelState(string panelName, bool opened)
        {
            if (!_enabled) return;

            int panelTag = ComputeStableTag(panelName);
            lock (_ringLock)
            {
                long nowQpc = _qpcNow();
                AppendLocked(nowQpc, KindPanelState, panelTag, opened ? 1f : 0f, 0f, 0f, opened ? 1 : 0);
            }
        }

        internal void NotifyFreezeProbe(string phase, int uiTickAgeMs)
        {
            if (!_enabled) return;

            int phaseCode = ClassifyFreezePhase(phase);
            int safeAge = uiTickAgeMs > 0 ? uiTickAgeMs : 0;
            bool isExit = string.Equals(phase, "stale_exit", StringComparison.Ordinal)
                || string.Equals(phase, "hung_exit", StringComparison.Ordinal);
            bool isAnomaly = string.Equals(phase, "stale_enter", StringComparison.Ordinal)
                || string.Equals(phase, "stale_tick", StringComparison.Ordinal)
                || string.Equals(phase, "hung_window", StringComparison.Ordinal)
                || string.Equals(phase, "queue_probe_pending", StringComparison.Ordinal);

            long nowQpc;
            lock (_ringLock)
            {
                nowQpc = _qpcNow();
                AppendLocked(nowQpc, KindFreezeProbe, phaseCode, safeAge, 0f, 0f, isAnomaly ? 1 : 0);
                if (isExit)
                {
                    _episodes[EpisodeFreezeProbe].Active = false;
                    _episodes[EpisodeFreezeProbe].LastDumpedValueMs = 0;
                }
            }

            if (isAnomaly)
                TryTriggerDumpInternal("freeze_probe", safeAge, UiStallThresholdMs, nowQpc, out _);
        }

        internal bool TryTriggerDump(string trigger, double valueMs, double thresholdMs)
        {
            if (!_enabled) return false;
            return TryTriggerDumpInternal(trigger, valueMs, thresholdMs, nowQpcOverride: null, out _);
        }

        private bool TryTriggerDumpInternal(
            string trigger,
            double valueMs,
            double thresholdMs,
            long? nowQpcOverride,
            out bool blockedByCooldownOrCap)
        {
            blockedByCooldownOrCap = false;
            if (!_enabled) return false;

            string safeTrigger = string.IsNullOrEmpty(trigger) ? "unknown" : trigger;
            double safeValueMs = double.IsFinite(valueMs) && valueMs >= 0 ? valueMs : 0.0;
            double safeThresholdMs = double.IsFinite(thresholdMs) && thresholdMs >= 0 ? thresholdMs : 0.0;
            int episodeSlot = ResolveEpisodeSlot(safeTrigger);

            FlightEntry[] snapshot;
            int dumpSeq;
            int suppressedSnapshot;
            long overwrittenSnapshot;
            long nowQpc;

            lock (_ringLock)
            {
                nowQpc = nowQpcOverride ?? _qpcNow();
                if (_dumpCount >= MaxDumpsPerSession)
                {
                    _suppressedDumpCount++;
                    blockedByCooldownOrCap = true;
                    return false;
                }

                ref EpisodeState ep = ref _episodes[episodeSlot];
                if (ep.Active)
                {
                    bool escalated = ep.LastDumpedValueMs > 0
                        ? safeValueMs >= ep.LastDumpedValueMs * 2.0
                        : safeValueMs > 0;
                    if (!escalated)
                    {
                        _suppressedDumpCount++;
                        return false;
                    }
                }

                if (_hasDumpedOnce)
                {
                    double sinceLastMs = (nowQpc - _lastDumpQpc) * 1000.0 / _qpcFreq;
                    if (sinceLastMs < DumpCooldownMs)
                    {
                        _suppressedDumpCount++;
                        blockedByCooldownOrCap = true;
                        return false;
                    }
                }

                _dumpCount++;
                dumpSeq = _dumpCount;
                suppressedSnapshot = _suppressedDumpCount;
                overwrittenSnapshot = _overwrittenCount;
                _hasDumpedOnce = true;
                _lastDumpQpc = nowQpc;
                ep.Active = true;
                ep.LastDumpedValueMs = safeValueMs;

                // A020: Filter window relative to the dump trigger timestamp, not the newest stored entry.
                double triggerTMs = ComputeTimestampMs(nowQpc);
                snapshot = CopyWindowEntriesLocked(triggerTMs);
            }

            // Strictly outside _ringLock: emit snapshot via async sink.
            int tid = Environment.CurrentManagedThreadId;
            try
            {
                _emitSink(
                    "flight_recorder_dump",
                    2,
                    nowQpc,
                    tid,
                    () => BuildDumpPayload(
                        safeTrigger,
                        safeValueMs,
                        safeThresholdMs,
                        dumpSeq,
                        suppressedSnapshot,
                        overwrittenSnapshot,
                        snapshot),
                    true);
            }
            catch
            {
                // Telemetry sink must never fail callers.
            }

            return true;
        }

        private FlightEntry[] CopyWindowEntriesLocked(double triggerTMs)
        {
            if (_count == 0)
                return Array.Empty<FlightEntry>();

            int start = (_count == Capacity) ? _head : 0;
            double cutoffTMs = triggerTMs - (RequestedWindowSec * 1000.0);

            int firstIncluded = 0;
            while (firstIncluded < _count)
            {
                int idx = (start + firstIncluded) % Capacity;
                if (_ring[idx].TMs >= cutoffTMs)
                    break;
                firstIncluded++;
            }

            int resultCount = _count - firstIncluded;
            if (resultCount <= 0)
                return Array.Empty<FlightEntry>();

            var result = new FlightEntry[resultCount];
            for (int i = 0; i < resultCount; i++)
            {
                result[i] = _ring[(start + firstIncluded + i) % Capacity];
            }
            return result;
        }

        private static JObject BuildDumpPayload(
            string trigger,
            double valueMs,
            double thresholdMs,
            int dumpSeq,
            int suppressedCount,
            long overwrittenEntries,
            FlightEntry[] entries)
        {
            var entriesArr = new JArray();
            double minTMs = double.PositiveInfinity;
            double maxTMs = double.NegativeInfinity;
            for (int i = 0; i < entries.Length; i++)
            {
                FlightEntry e = entries[i];
                if (e.TMs < minTMs) minTMs = e.TMs;
                if (e.TMs > maxTMs) maxTMs = e.TMs;
                entriesArr.Add(new JArray(
                    Math.Round(e.TMs, 3),
                    e.Kind,
                    e.Scene,
                    Math.Round(e.A, 3),
                    Math.Round(e.B, 3),
                    Math.Round(e.C, 3),
                    e.Flags));
            }

            double actualSpanSec = entries.Length >= 2 && double.IsFinite(minTMs) && double.IsFinite(maxTMs)
                ? Math.Max(0.0, (maxTMs - minTMs) / 1000.0)
                : 0.0;

            return new JObject
            {
                ["trigger"] = trigger,
                ["triggerValueMs"] = Math.Round(valueMs, 3),
                ["thresholdMs"] = Math.Round(thresholdMs, 3),
                ["dumpSeq"] = dumpSeq,
                ["suppressedCount"] = suppressedCount,
                ["requestedWindowSec"] = RequestedWindowSec,
                ["actualSpanSec"] = Math.Round(actualSpanSec, 3),
                ["overwrittenEntries"] = overwrittenEntries,
                ["entryCount"] = entries.Length,
                ["entries"] = entriesArr
            };
        }

        internal void ResetForTests()
        {
            lock (_ringLock)
            {
                Array.Clear(_ring, 0, _ring.Length);
                Array.Clear(_episodes, 0, _episodes.Length);
                _head = 0;
                _count = 0;
                _overwrittenCount = 0;
                _dumpCount = 0;
                _suppressedDumpCount = 0;
                _hasDumpedOnce = false;
                _lastDumpQpc = 0;
                _lastCompositorGapMs = 0.0;
                _hasCompositorGapBaseline = true;
            }
        }

        private static int ResolveEpisodeSlot(string trigger)
        {
            return trigger switch
            {
                "ui_stall" => EpisodeUiStall,
                "compositor_spike" => EpisodeCompositorSpike,
                "compositor_gap" => EpisodeCompositorGap,
                "as2_spike" => EpisodeAs2Spike,
                "freeze_probe" => EpisodeFreezeProbe,
                _ => EpisodeOther
            };
        }

        private static int ClassifyFreezePhase(string phase)
        {
            return phase switch
            {
                "stale_enter" => 1,
                "stale_tick" => 2,
                "stale_exit" => 3,
                "queue_probe" => 4,
                "queue_probe_pending" => 5,
                "hung_window" => 6,
                "vacuum" => 7,
                "hung_exit" => 8,
                _ => 0
            };
        }

        private static int ComputeStableTag(string text)
        {
            if (string.IsNullOrEmpty(text)) return 0;
            unchecked
            {
                int hash = 216613626;
                for (int i = 0; i < text.Length; i++)
                {
                    hash = (hash ^ text[i]) * 16777619;
                }
                return hash & 0x7FFFFFFF;
            }
        }
    }
}
