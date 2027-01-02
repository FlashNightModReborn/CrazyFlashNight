using System;
using System.Collections.Generic;
using System.Reflection;
using System.Runtime.InteropServices;
using CF7Launcher.Guardian.WorldCompositor;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Guardian;

public sealed class CompositorDiagnosticsTests
{
    [Fact]
    public void OptionalDirectFxStatsHaveIndependentLayout()
    {
        Assert.Equal(128, Marshal.SizeOf<NativeCompositorSession.DirectFxStats>());
        Assert.Equal(120, Marshal.OffsetOf<NativeCompositorSession.DirectFxStats>("MaxChangeMs").ToInt32());
        Assert.Equal(8, Marshal.OffsetOf<NativeCompositorSession.DirectFxStats>("Presents").ToInt32());
        Assert.Equal(72, Marshal.OffsetOf<NativeCompositorSession.DirectFxStats>("ProofReads").ToInt32());
        Assert.Equal(96, Marshal.OffsetOf<NativeCompositorSession.DirectFxStats>("ProofErrors").ToInt32());
    }

    [Fact]
    public void NativeAbi13_StructLayoutsMatchFrozenSpec()
    {
        Assert.Equal(88, Marshal.SizeOf<NativeCompositorSession.TimingStats>());
        Assert.Equal(232, Marshal.SizeOf<NativeCompositorSession.PresentationDiagStats>());
        Assert.Equal(80, Marshal.SizeOf<NativeCompositorSession.WorldGapStats>());
        Assert.Equal(104, Marshal.SizeOf<NativeCompositorSession.SourceCounters>());

        Type t = typeof(NativeCompositorSession.WorldGapStats);
        Assert.Equal(0, Marshal.OffsetOf(t, nameof(NativeCompositorSession.WorldGapStats.Size)).ToInt32());
        Assert.Equal(4, Marshal.OffsetOf(t, nameof(NativeCompositorSession.WorldGapStats.Route)).ToInt32());
        Assert.Equal(8, Marshal.OffsetOf(t, nameof(NativeCompositorSession.WorldGapStats.FreshWorldFrames)).ToInt32());
        Assert.Equal(16, Marshal.OffsetOf(t, nameof(NativeCompositorSession.WorldGapStats.RepeatPresents)).ToInt32());
        Assert.Equal(24, Marshal.OffsetOf(t, nameof(NativeCompositorSession.WorldGapStats.Over67Count)).ToInt32());
        Assert.Equal(32, Marshal.OffsetOf(t, nameof(NativeCompositorSession.WorldGapStats.Over100Count)).ToInt32());
        Assert.Equal(40, Marshal.OffsetOf(t, nameof(NativeCompositorSession.WorldGapStats.Over250Count)).ToInt32());
        Assert.Equal(48, Marshal.OffsetOf(t, nameof(NativeCompositorSession.WorldGapStats.Excess67MsTotal)).ToInt32());
        Assert.Equal(56, Marshal.OffsetOf(t, nameof(NativeCompositorSession.WorldGapStats.WindowLongestGapMs)).ToInt32());
        Assert.Equal(64, Marshal.OffsetOf(t, nameof(NativeCompositorSession.WorldGapStats.SessionLongestGapMs)).ToInt32());
        Assert.Equal(72, Marshal.OffsetOf(t, nameof(NativeCompositorSession.WorldGapStats.CurrentNoNewWorldMs)).ToInt32());
    }

    [Theory]
    [InlineData(false, "off", false)]
    [InlineData(false, "0", false)]
    [InlineData(false, "suppress", false)]
    [InlineData(true, null, false)]
    [InlineData(true, "", false)]
    [InlineData(true, "on", false)]
    [InlineData(true, "1", false)]
    [InlineData(true, "off", true)]
    [InlineData(true, "OFF", true)]
    [InlineData(true, " 0 ", true)]
    [InlineData(true, "suppress", true)]
    [InlineData(true, "  SUPPRESS  ", true)]
    public void ComputeDirectVisualCombatFxSuppression_RespectsRouteAndEnvValues(
        bool directVisual, string envValue, bool expected)
    {
        Assert.Equal(expected, WorldCompositorController.ComputeDirectVisualCombatFxSuppression(directVisual, envValue));
    }

    [Theory]
    [InlineData(true, true)]
    [InlineData(false, true)]
    [InlineData(true, false)]
    [InlineData(false, false)]
    public void CombatFxCaps_OnlyExplicitDirectVisualSuppressionGrantsAs2Fallback(bool available, bool worldLights)
    {
        var unchanged = WorldCompositorController.ResolveCombatFxCaps(available, worldLights, false);
        Assert.Equal(available, unchanged.Native);
        Assert.Equal(worldLights, unchanged.WorldLights);
        Assert.Equal(available || worldLights, unchanged.IncludeStyles);
        Assert.False(unchanged.DirectVisualFallback);

        var fallback = WorldCompositorController.ResolveCombatFxCaps(available, worldLights, true);
        Assert.False(fallback.Native);
        Assert.False(fallback.WorldLights);
        Assert.False(fallback.IncludeStyles);
        Assert.True(fallback.DirectVisualFallback);
    }

    [Fact]
    public void IsHudCostProfilingRequested_HonorsHudProfileAndProfileDeepEnv()
    {
        string prevHud = Environment.GetEnvironmentVariable("CF7_PLAYER_HUD_PROFILE");
        string prevDeep = Environment.GetEnvironmentVariable("CF7_PROFILE_DEEP");
        try
        {
            Environment.SetEnvironmentVariable("CF7_PLAYER_HUD_PROFILE", null);
            Environment.SetEnvironmentVariable("CF7_PROFILE_DEEP", null);
            Assert.False(WorldCompositorController.IsHudCostProfilingRequested);

            Environment.SetEnvironmentVariable("CF7_PLAYER_HUD_PROFILE", "0");
            Environment.SetEnvironmentVariable("CF7_PROFILE_DEEP", "0");
            Assert.False(WorldCompositorController.IsHudCostProfilingRequested);

            Environment.SetEnvironmentVariable("CF7_PLAYER_HUD_PROFILE", "1");
            Assert.True(WorldCompositorController.IsHudCostProfilingRequested);

            Environment.SetEnvironmentVariable("CF7_PLAYER_HUD_PROFILE", null);
            Environment.SetEnvironmentVariable("CF7_PROFILE_DEEP", "1");
            Assert.True(WorldCompositorController.IsHudCostProfilingRequested);
        }
        finally
        {
            Environment.SetEnvironmentVariable("CF7_PLAYER_HUD_PROFILE", prevHud);
            Environment.SetEnvironmentVariable("CF7_PROFILE_DEEP", prevDeep);
        }
    }

    [Fact]
    public void ProcessCompositorDiagnosticsSample_PassivePollSkipsPresentationDiagWhenHudCostInactive()
    {
        int timingCalls = 0, gapCalls = 0, presDiagCalls = 0;
        JObject capturedPayload = null;
        string capturedEventName = null;
        int capturedTier = -1;
        bool capturedHighPriority = true;
        var logs = new List<string>();
        ulong lastPresented = 0;

        var stats = new NativeCompositorSession.Stats
        {
            Size = (uint)Marshal.SizeOf<NativeCompositorSession.Stats>(),
            State = 1,
            Width = 1024,
            Height = 576,
            Received = 120,
            Presented = 115,
            Superseded = 5,
            CpuReadbacks = 0,
            SubmitMs = 1.25,
            PresentMs = 0.75,
            LastFrameQpcMs = 980.0,
            Adapter = "TestGPU",
            Message = "ok"
        };
        var timing = new NativeCompositorSession.TimingStats
        {
            Size = 88,
            Count = 60,
            IntervalCount = 59,
            FreshCount = 55,
            Presented = 115,
            LastPresentQpcMs = 990.0,
            IntervalP50Ms = 33.3,
            IntervalP95Ms = 36.1,
            IntervalP99Ms = 42.0,
            IntervalMaxMs = 51.2,
            SubmitP95Ms = 1.8,
            PresentP95Ms = 0.9,
            FreshAgeP95Ms = 12.4
        };
        var gap = new NativeCompositorSession.WorldGapStats
        {
            Size = 80,
            Route = 0u,
            FreshWorldFrames = 100,
            RepeatPresents = 15,
            Over67Count = 2,
            Over100Count = 1,
            Over250Count = 0,
            Excess67MsTotal = 45.5,
            WindowLongestGapMs = 112.4,
            SessionLongestGapMs = 180.0,
            CurrentNoNewWorldMs = 16.2
        };

        WorldCompositorController.ProcessCompositorDiagnosticsSample(
            stats,
            ready: true,
            advancing: true,
            nowMs: 1000.0,
            scene: 42,
            outputWidth: 1920,
            outputHeight: 1080,
            rasterUploads: 7,
            rasterUploadedBytes: 65536,
            hudCostEffective: false,
            defaultRoute: "wgc",
            eligibleForTrigger: true,
            lastReadyLight: 7.0,
            appliedHeight: 1080,
            everReady: true,
            frameAdvancing: true,
            captureGeneration: 3,
            focusTraceEnabled: false,
            includeSourceCounters: false,
            ref lastPresented,
            () => { timingCalls++; return timing; },
            () => { gapCalls++; return gap; },
            () => { presDiagCalls++; return default(NativeCompositorSession.PresentationDiagStats); },
            () => null,
            () => null,
            () => new NativeCompositorSession.PostprocessStats { CasEnabled = 1, AppliedSharpness = 0.25f, InputScale = 1.5f },
            () => new NativeCompositorSession.CasStageStats { AppliedStage = 1 },
            (eventName, tier, _, _, builder, highPriority) =>
            {
                capturedEventName = eventName;
                capturedTier = tier;
                capturedHighPriority = highPriority;
                capturedPayload = builder();
            },
            (_, _, _, _, _, _, _, _) => { },
            (_, _) => { },
            logs.Add,
            (stage, ex) => Assert.Fail($"Unexpected error at {stage}: {ex}"));

        Assert.Equal(1, timingCalls);
        Assert.Equal(1, gapCalls);
        Assert.Equal(0, presDiagCalls); // M10: MUST NOT call Signal()-bearing ReadPresentationDiag when inactive.
        Assert.Equal("compositor_timing", capturedEventName);
        Assert.Equal(1, capturedTier);
        Assert.False(capturedHighPriority);
        Assert.NotNull(capturedPayload);
        Assert.Equal("wgc", capturedPayload.Value<string>("compositorRoute"));
        Assert.Equal(42L, capturedPayload.Value<long>("scene"));
        Assert.True(capturedPayload.Value<bool>("worldGapAvailable"));
        Assert.Equal(100ul, capturedPayload.Value<ulong>("freshWorldFrames"));
        Assert.Equal(15ul, capturedPayload.Value<ulong>("repeatPresents"));
        Assert.Equal(112.4, capturedPayload.Value<double>("longestNoNewWorldMs"));
        Assert.Equal(180.0, capturedPayload.Value<double>("sessionLongestNoNewWorldMs"));
        Assert.Equal(16.2, capturedPayload.Value<double>("currentNoNewWorldMs"));
        Assert.Equal(2ul, capturedPayload.Value<ulong>("noNewWorldOver67"));
        Assert.Equal(1ul, capturedPayload.Value<ulong>("noNewWorldOver100"));
        Assert.Equal(0ul, capturedPayload.Value<ulong>("noNewWorldOver250"));
        Assert.Equal(45.5, capturedPayload.Value<double>("excess67MsTotal"));
        Assert.False(capturedPayload.Value<bool>("physicalScanoutVerified"));
        Assert.False(capturedPayload.Value<bool>("hudCostEffective"));
        Assert.Equal(JTokenType.Null, capturedPayload["presentationDiag"].Type);

        string frameLog = Assert.Single(logs);
        Assert.StartsWith("event=world_compositor_frame ", frameLog);
        Assert.Contains(" route=wgc longestNoNewWorldMs=112.4", frameLog);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void TimingPayload_RecordsObservedSourceAndGapOnceForDeferredWriter(bool gpu)
    {
        var source = new NativeCompositorSession.SourceCounters
        {
            Size = 104, Mode = gpu ? 6u : 0u, Generation = 12, Sequence = 72, Reason = 0,
            WgcSessionAttempts = gpu ? 0u : 1u, WgcFrames = gpu ? 0ul : 72ul, WgcConsumed = gpu ? 0ul : 69ul,
            GpuFrames = gpu ? 72ul : 0ul, GpuConsumed = gpu ? 70ul : 0ul, GpuDiscarded = gpu ? 2ul : 0ul,
        };
        var gap = new NativeCompositorSession.WorldGapStats { Size = 80, Route = gpu ? 2u : 0u };
        var stats = new NativeCompositorSession.Stats { State = 1, Presented = 85, Width = 1280, Height = 720 };
        ulong last = 0;
        int sourceReads = 0, gapReads = 0, postReads = 0, casReads = 0;
        Func<JObject> build = null;
        string flightRoute = null;
        var logs = new List<string>();
        WorldCompositorController.ProcessCompositorDiagnosticsSample(
            stats, true, true, 1500.0, 1, 1600, 900, 0, 0,
            hudCostEffective: false, defaultRoute: gpu ? "wgc" : "gpu_world", eligibleForTrigger: true,
            lastReadyLight: 7.0, appliedHeight: 720, everReady: true, frameAdvancing: true, captureGeneration: 3,
            focusTraceEnabled: false, includeSourceCounters: true, ref last,
            () => null, () => { gapReads++; return gap; }, null, null,
            () => { sourceReads++; return source; },
            () => { postReads++; return new NativeCompositorSession.PostprocessStats {
                CasEnabled = 1, AppliedSharpness = 0.25f, FeedbackEnabled = 1, HistoryValid = 1, HistoryWeight = 0.5f }; },
            () => { casReads++; return new NativeCompositorSession.CasStageStats { AppliedStage = 2 }; },
            (_, _, _, _, builder, _) => build = builder,
            (_, _, _, _, _, route, _, _) => flightRoute = route, null, logs.Add,
            (stage, ex) => Assert.Fail($"Unexpected error at {stage}: {ex}"));
        string expectedRoute = gpu ? "gpu_world" : "wgc";
        Assert.Equal(expectedRoute, flightRoute);
        Assert.Contains(logs, line => line.Contains("world_compositor_source mode=" + expectedRoute + " "));
        source = default;
        gap = default;
        JObject payload = build();
        Assert.Equal((1, 1, 1, 1), (gapReads, sourceReads, postReads, casReads));
        Assert.Equal(expectedRoute, payload.Value<string>("compositorRoute"));
        Assert.Equal(gpu ? 2u : 0u, (uint)payload["gapRoute"]);
        Assert.Equal(gpu ? 6u : 0u, (uint)payload["sourceMode"]);
        Assert.Equal(3ul, (ulong)payload["captureGeneration"]);
        Assert.Equal(12u, (uint)payload["sourceGeneration"]);
        Assert.Equal(72u, (uint)payload["sourceSequence"]);
        Assert.Equal(gpu ? 0u : 1u, (uint)payload["wgcSessionAttempts"]);
        Assert.Equal(gpu ? 0ul : 72ul, (ulong)payload["wgcFrames"]);
        Assert.Equal(gpu ? 0ul : 69ul, (ulong)payload["wgcConsumed"]);
        Assert.Equal(gpu ? 72ul : 0ul, (ulong)payload["gpuFrames"]);
        Assert.Equal(gpu ? 70ul : 0ul, (ulong)payload["gpuConsumed"]);
        Assert.Equal(gpu ? 2ul : 0ul, (ulong)payload["gpuDiscarded"]);
        Assert.Equal(0ul, (ulong)payload["sourceFallbacks"]);
        Assert.Equal(0ul, (ulong)payload["sourceFailures"]);
        Assert.True((bool)payload["casEnabled"]);
        Assert.Equal(0.25, (double)payload["casSharpness"]);
        Assert.Equal(2u, (uint)payload["casStage"]);
        Assert.True((bool)payload["feedbackEnabled"]);
        Assert.True((bool)payload["feedbackHistoryValid"]);
        Assert.Equal(0.5, (double)payload["feedbackHistoryWeight"]);
    }

    [Fact]
    public void TimingPayload_MissingExportsNeverProveZeroCapture()
    {
        ulong last = 0;
        JObject payload = null;
        WorldCompositorController.ProcessCompositorDiagnosticsSample(
            default, true, true, 1500.0, 1, 1600, 900, 0, 0,
            hudCostEffective: false, defaultRoute: "gpu_world", eligibleForTrigger: true,
            lastReadyLight: 7.0, appliedHeight: 720, everReady: true, frameAdvancing: true, captureGeneration: 3,
            focusTraceEnabled: false, includeSourceCounters: true, ref last,
            null, () => null, null, null, () => null, null, null,
            (_, _, _, _, builder, _) => payload = builder(), null, null, null,
            (stage, ex) => Assert.Fail($"Unexpected error at {stage}: {ex}"));
        Assert.Equal("gpu_world", (string)payload["compositorRoute"]);
        Assert.False((bool)payload["worldGapAvailable"]);
        foreach (string key in new[] { "gapRoute", "sourceMode", "wgcSessionAttempts", "wgcFrames", "wgcConsumed",
            "gpuFrames", "gpuConsumed", "gpuDiscarded", "sourceFallbacks", "sourceFailures",
            "casEnabled", "casSharpness", "casStage", "feedbackEnabled", "feedbackHistoryValid", "feedbackHistoryWeight" })
            Assert.Equal(JTokenType.Null, payload[key].Type);
    }

    [Fact]
    public void ProcessCompositorDiagnosticsSample_PopulatesPresentationDiagWhenHudCostActive_AndTracksSerialChanges()
    {
        int presDiagCalls = 0;
        JObject capturedPayload = null;
        var flightCalls = new List<(string Route, double GapMs, bool SerialChanged, bool Eligible)>();
        ulong lastPresented = 0;

        var stats = new NativeCompositorSession.Stats { State = 1, Presented = 50, Width = 1280, Height = 720, Adapter = "GPU", Message = "ok" };
        var gap = new NativeCompositorSession.WorldGapStats { Size = 80, Route = 1u, WindowLongestGapMs = 412.5, FreshWorldFrames = 40, RepeatPresents = 10 };
        var presDiag = new NativeCompositorSession.PresentationDiagStats
        {
            Size = 232,
            Enabled = 1,
            Completed = 30,
            ShakeStageCreates = 1,
            WakeFreshSource = 28,
            WakeHudVersion = 2
        };

        void RunOnce(ulong presented, bool eligible)
        {
            stats.Presented = presented;
            WorldCompositorController.ProcessCompositorDiagnosticsSample(
                stats, true, true, 2000.0, 7, 1280, 720, 0, 0,
                hudCostEffective: true, defaultRoute: "wgc", eligibleForTrigger: eligible,
                lastReadyLight: 7.0, appliedHeight: 720, everReady: true, frameAdvancing: true, captureGeneration: 1,
                focusTraceEnabled: false, includeSourceCounters: false,
                ref lastPresented,
                () => new NativeCompositorSession.TimingStats { Size = 88, IntervalMaxMs = 130.0, SubmitP95Ms = 2.0, PresentP95Ms = 1.0 },
                () => gap,
                () => { presDiagCalls++; return presDiag; },
                () => null, () => null,
                () => default, () => default,
                (_, _, _, _, builder, _) => capturedPayload = builder(),
                (_, _, _, longestGap, _, route, serialChanged, isEligible) => flightCalls.Add((route, longestGap, serialChanged, isEligible)),
                (_, _) => { },
                _ => { },
                (stage, ex) => Assert.Fail($"Unexpected error at {stage}: {ex}"));
        }

        RunOnce(50, eligible: true);
        RunOnce(50, eligible: true); // Unchanged Presented count -> presentedSerialChanged MUST be false (M06).
        RunOnce(51, eligible: false);

        Assert.Equal(3, presDiagCalls);
        Assert.Equal("visual_only", capturedPayload.Value<string>("compositorRoute"));
        Assert.True(capturedPayload.Value<bool>("hudCostEffective"));
        var diagObj = Assert.IsType<JObject>(capturedPayload["presentationDiag"]);
        Assert.True(diagObj.Value<bool>("enabled"));
        Assert.Equal(30ul, diagObj.Value<ulong>("completed"));
        Assert.Equal(1ul, diagObj.Value<ulong>("shakeStageCreates"));
        Assert.Equal(28ul, diagObj.Value<ulong>("wakeFreshSource"));

        Assert.Equal(3, flightCalls.Count);
        Assert.Equal(("visual_only", 412.5, true, true), flightCalls[0]);
        Assert.Equal(("visual_only", 412.5, false, true), flightCalls[1]);
        Assert.Equal(("visual_only", 412.5, true, false), flightCalls[2]);
    }

    [Fact]
    public void ProcessCompositorDiagnosticsSample_IsolatesExceptionsWithoutEscaping()
    {
        var errors = new List<string>();
        var logs = new List<string>();
        ulong lastPresented = 0;
        var stats = new NativeCompositorSession.Stats { State = 1, Received = 10, Presented = 9, Width = 1024, Height = 576, Adapter = "GPU", Message = "ok" };

        WorldCompositorController.ProcessCompositorDiagnosticsSample(
            stats, true, true, 1500.0, 1, 1024, 576, 0, 0,
            hudCostEffective: true, defaultRoute: "wgc", eligibleForTrigger: true,
            lastReadyLight: 7.0, appliedHeight: 576, everReady: true, frameAdvancing: true, captureGeneration: 1,
            focusTraceEnabled: true, includeSourceCounters: true,
            ref lastPresented,
            () => throw new InvalidOperationException("timing failed"),
            () => throw new InvalidOperationException("gap failed"),
            () => throw new InvalidOperationException("diag failed"),
            () => throw new InvalidOperationException("pacing failed"),
            () => throw new InvalidOperationException("source failed"),
            () => throw new InvalidOperationException("postprocess failed"),
            () => throw new InvalidOperationException("cas failed"),
            (_, _, _, _, _, _) => throw new InvalidOperationException("enqueue failed"),
            (_, _, _, _, _, _, _, _) => throw new InvalidOperationException("flight failed"),
            (_, _) => throw new InvalidOperationException("focus failed"),
            logs.Add,
            (stage, _) => errors.Add(stage));

        Assert.Contains("read_timing", errors);
        Assert.Contains("read_world_gap", errors);
        Assert.Contains("read_presentation_diag", errors);
        Assert.Contains("enqueue_compositor_timing", errors);
        Assert.Contains("flight_recorder", errors);
        Assert.Contains("dev_pacing", errors);
        Assert.Contains("source_counters", errors);
        Assert.Contains("read_postprocess", errors);
        Assert.Contains("read_cas_stage", errors);
        Assert.Contains(logs, l => l.StartsWith("event=world_compositor_frame ") && l.Contains(" route=wgc longestNoNewWorldMs=na"));
    }

    [Fact]
    public void ProcessCompositorDiagnosticsSample_B_N03_DistinguishesUnavailableWorldGapFromObservedZeroGap()
    {
        JObject unavailablePayload = null;
        JObject observedZeroPayload = null;
        var unavailableLogs = new List<string>();
        var observedZeroLogs = new List<string>();
        ulong lastPresented = 0;

        var stats = new NativeCompositorSession.Stats { State = 1, Received = 20, Presented = 20, Width = 1024, Height = 576, Adapter = "GPU", Message = "ok" };

        // Case 1: Old native DLL / unavailable ProbeGetWorldGapStats (returns null).
        WorldCompositorController.ProcessCompositorDiagnosticsSample(
            stats, true, true, 1000.0, 3, 1024, 576, 0, 0,
            hudCostEffective: false, defaultRoute: "wgc", eligibleForTrigger: true,
            lastReadyLight: 7.0, appliedHeight: 576, everReady: true, frameAdvancing: true, captureGeneration: 1,
            focusTraceEnabled: false, includeSourceCounters: false,
            ref lastPresented,
            () => new NativeCompositorSession.TimingStats { Size = 88, Count = 10 },
            () => null,
            () => null, () => null, () => null, () => default, () => default,
            (_, _, _, _, builder, _) => unavailablePayload = builder(),
            (_, _, _, _, _, _, _, _) => { },
            (_, _) => { },
            unavailableLogs.Add,
            (stage, ex) => Assert.Fail($"Unexpected error at {stage}: {ex}"));

        Assert.NotNull(unavailablePayload);
        Assert.False(unavailablePayload.Value<bool>("worldGapAvailable"));
        Assert.Equal(JTokenType.Null, unavailablePayload["freshWorldFrames"].Type);
        Assert.Equal(JTokenType.Null, unavailablePayload["repeatPresents"].Type);
        Assert.Equal(JTokenType.Null, unavailablePayload["longestNoNewWorldMs"].Type);
        Assert.Equal(JTokenType.Null, unavailablePayload["sessionLongestNoNewWorldMs"].Type);
        Assert.Equal(JTokenType.Null, unavailablePayload["currentNoNewWorldMs"].Type);
        Assert.Equal(JTokenType.Null, unavailablePayload["noNewWorldOver67"].Type);
        Assert.Equal(JTokenType.Null, unavailablePayload["noNewWorldOver100"].Type);
        Assert.Equal(JTokenType.Null, unavailablePayload["noNewWorldOver250"].Type);
        Assert.Equal(JTokenType.Null, unavailablePayload["excess67MsTotal"].Type);
        Assert.Contains(unavailableLogs, l => l.Contains(" route=wgc longestNoNewWorldMs=na"));

        // Case 2: Available export observing an actual zero-gap session.
        var zeroGap = new NativeCompositorSession.WorldGapStats { Size = 80, Route = 0u };
        WorldCompositorController.ProcessCompositorDiagnosticsSample(
            stats, true, true, 2000.0, 3, 1024, 576, 0, 0,
            hudCostEffective: false, defaultRoute: "wgc", eligibleForTrigger: true,
            lastReadyLight: 7.0, appliedHeight: 576, everReady: true, frameAdvancing: true, captureGeneration: 1,
            focusTraceEnabled: false, includeSourceCounters: false,
            ref lastPresented,
            () => new NativeCompositorSession.TimingStats { Size = 88, Count = 10 },
            () => zeroGap,
            () => null, () => null, () => null, () => default, () => default,
            (_, _, _, _, builder, _) => observedZeroPayload = builder(),
            (_, _, _, _, _, _, _, _) => { },
            (_, _) => { },
            observedZeroLogs.Add,
            (stage, ex) => Assert.Fail($"Unexpected error at {stage}: {ex}"));

        Assert.NotNull(observedZeroPayload);
        Assert.True(observedZeroPayload.Value<bool>("worldGapAvailable"));
        Assert.Equal(0ul, observedZeroPayload.Value<ulong>("freshWorldFrames"));
        Assert.Equal(0.0, observedZeroPayload.Value<double>("longestNoNewWorldMs"));
        Assert.Equal(0.0, observedZeroPayload.Value<double>("sessionLongestNoNewWorldMs"));
        Assert.Equal(0.0, observedZeroPayload.Value<double>("currentNoNewWorldMs"));
        Assert.Equal(0ul, observedZeroPayload.Value<ulong>("noNewWorldOver67"));
        Assert.Contains(observedZeroLogs, l => l.Contains(" route=wgc longestNoNewWorldMs=0.0"));
    }

    [Fact]
    public void WorldCompositorController_ExposesFrozenDiagnosticsContractMethods()
    {
        Type t = typeof(WorldCompositorController);
        const BindingFlags StaticInternal = BindingFlags.Static | BindingFlags.NonPublic | BindingFlags.Public;
        const BindingFlags InstancePrivate = BindingFlags.Instance | BindingFlags.NonPublic;

        Assert.NotNull(t.GetMethod("ComputeDirectVisualCombatFxSuppression", StaticInternal, null, new[] { typeof(bool), typeof(string) }, null));
        Assert.NotNull(t.GetProperty("IsCombatFxSuppressedForDirectVisual", StaticInternal));
        Assert.NotNull(t.GetProperty("IsHudCostProfilingRequested", StaticInternal));
        Assert.NotNull(t.GetMethod("ResolveCompositorRoute", InstancePrivate, null, Type.EmptyTypes, null));
        Assert.NotNull(t.GetMethod("ShouldEnableNativeCombatFx", InstancePrivate, null, new[] { typeof(string).MakeByRefType() }, null));
        Assert.NotNull(t.GetMethod("RecordDirectVisualCombatFxAudit", InstancePrivate, null, new[] { typeof(bool), typeof(bool) }, null));
        Assert.NotNull(t.GetMethod("EmitCompositorDiagnostics", InstancePrivate, null, new[] { typeof(NativeCompositorSession.Stats), typeof(bool), typeof(bool) }, null));
    }
}
