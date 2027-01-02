using System;
using System.Diagnostics;
using System.Globalization;
using System.Windows.Forms;
using CF7Launcher.Config;
using CF7Launcher.Diagnostic;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Guardian.WorldCompositor;

internal sealed partial class WorldCompositorController
{
    private NativeCompositorSession _lastDiagSession;
    private ulong _lastDiagPresentedCount;
    private long _hudRasterEpoch;

    // The two legacy raster fields measure producer-side damage text only. The
    // native counters distinguish CPU copies from actual D3D texture uploads.
    // Snapshot on the owner thread, never borrow a native handle on the writer.
    private NativeCompositorSession.HudLayerStats[] CaptureHudPlanes(NativeCompositorSession native)
    {
        try
        {
            var layers = new NativeCompositorSession.HudLayerStats[6];
            for (int i = 0; i < layers.Length; i++)
            {
                if (native.ReadHudLayer(i) is not { } stats) return null;
                layers[i] = stats;
            }
            return layers;
        }
        catch (Exception error) { ReportDiagException("hud_planes", error); return null; }
    }

    internal static JObject WithHudPlanes(JObject payload, NativeCompositorSession.HudLayerStats[] layers, long epoch)
    {
        if (layers == null) return payload;
        var planes = new JArray();
        ulong copied = 0, uploaded = 0, uploads = 0;
        foreach (var p in layers)
        {
            copied += p.CopiedBytes;
            uploaded += p.UploadedBytes;
            uploads += p.Uploads;
            planes.Add(new JObject {
                ["plane"] = p.Layer, ["layer"] = p.Layer == 5 ? 4u : p.Layer,
                ["full"] = p.FullAccepted, ["partial"] = p.PatchAccepted, ["clears"] = p.Clears,
                ["fallbacks"] = p.PatchFallbacks, ["copiedBytes"] = p.CopiedBytes,
                ["fullUploads"] = p.FullUploads, ["patchUploads"] = p.PatchUploads,
                ["uploadedBytes"] = p.UploadedBytes, ["textureCreates"] = p.TextureCreates
            });
        }
        payload["hudRaster"] = new JObject {
            ["epoch"] = epoch, ["copiedBytes"] = copied, ["uploadedBytes"] = uploaded,
            ["uploads"] = uploads, ["planes"] = planes
        };
        return payload;
    }

    private (int Gen, bool Sprites, bool Lights, bool Suppressed)? _lastCombatFxAuditState;
    private string _lastDiagErrorType;

    internal static bool ComputeDirectVisualCombatFxSuppression(bool directVisual, string envValue)
    {
        if (!directVisual) return false;
        string v = (envValue ?? "").Trim();
        return string.Equals(v, "off", StringComparison.OrdinalIgnoreCase)
            || v == "0"
            || string.Equals(v, "suppress", StringComparison.OrdinalIgnoreCase);
    }

    internal static bool IsCombatFxSuppressedForDirectVisual =>
        ComputeDirectVisualCombatFxSuppression(
            DevSwfBackend.DirectVisual,
            Environment.GetEnvironmentVariable("CF7_DEV_DIRECT_VISUAL_COMBAT_FX"));

    // An empty catalog can also mean startup or capability loss. Only an explicit
    // DirectVisual trial may switch native-only producers to local AS2 drawing.
    internal static (bool Native, bool WorldLights, bool IncludeStyles, bool DirectVisualFallback)
        ResolveCombatFxCaps(bool available, bool worldLights, bool directVisualSuppressed)
        => directVisualSuppressed
            ? (false, false, false, true)
            : (available, worldLights, available || worldLights, false);

    internal static bool IsHudCostProfilingRequested =>
        Environment.GetEnvironmentVariable("CF7_PLAYER_HUD_PROFILE") == "1"
        || Environment.GetEnvironmentVariable("CF7_PROFILE_DEEP") == "1";

    internal static string ConfiguredCompositorRoute =>
        DevSwfBackend.GpuWorld ? "gpu_world" : DevSwfBackend.DirectVisual ? "visual_only" : "wgc";

    private string ResolveCompositorRoute() => ConfiguredCompositorRoute;

    private bool ShouldEnableNativeCombatFx(out string suppressReason)
    {
        if (IsCombatFxSuppressedForDirectVisual)
        {
            suppressReason = "direct_visual_env";
            return false;
        }
        suppressReason = null;
        return true;
    }

    private void RecordDirectVisualCombatFxAudit(bool spritesReady, bool worldLights)
    {
        try
        {
            bool suppressed = IsCombatFxSuppressedForDirectVisual;
            string route = ResolveCompositorRoute();
            int gen = _combatFxCapsGeneration;
            var state = (gen, spritesReady, worldLights, suppressed);
            if (_lastCombatFxAuditState == state) return;
            _lastCombatFxAuditState = state;
            LogManager.Log(string.Format(
                CultureInfo.InvariantCulture,
                "event=combat_fx_route_audit route={0} suppressed={1} sprites={2} worldLights={3} gen={4}",
                route, suppressed, spritesReady, worldLights, gen));
            if (FocusTrace.Enabled)
            {
                FocusTrace.Record("world.combat_fx_route_audit", new
                {
                    route,
                    suppressed,
                    spritesReady,
                    worldLights,
                    generation = gen
                });
            }
        }
        catch
        {
            // Audit observation must never interrupt capability publication.
        }
    }

    private void LogDirectFx()
    {
        try
        {
            if (_native?.ReadDirectFx() is not { } d) return;
            LogManager.Log(FormattableString.Invariant(
                $"event=direct_fx_draw enabled={d.Enabled != 0} presents={d.Presents} spriteFrames={d.SpriteFrames} sprites={d.Sprites} casings={d.Casings} muzzles={d.Muzzles} impacts={d.Impacts} blood={d.Blood} clears={d.Clears} proofReads={d.ProofReads} proofPixels={d.ProofPixels} invalidPremul={d.InvalidPremul} proofErrors={d.ProofErrors} updates={d.Updates} coalesced={d.Coalesced} maxChangeMs={d.MaxChangeMs:F2}"));
        }
        catch (Exception ex) { LogManager.Log("event=direct_fx_diag_error error="+ex.GetType().Name); }
    }

    private void EmitCompositorDiagnostics(NativeCompositorSession.Stats stats, bool ready, bool advancing)
    {
        try
        {
            var native = _native;
            if (native == null) return;

            if (!ReferenceEquals(native, _lastDiagSession))
            {
                _lastDiagSession = native;
                ++_hudRasterEpoch;
                _lastDiagPresentedCount = 0;
                _lastDiagErrorType = null;
            }

            double nowMs = NowMs();
            long scene = _frame?.Scene ?? 0L;
            // In root mode the logical input adapter need not own a window. Never
            // create a handle as a side effect of sampling an output rectangle.
            Form output = _surface?.Output;
            bool hasOutput = output != null && !output.IsDisposed && output.IsHandleCreated;
            int outputWidth = hasOutput ? output.ClientSize.Width : 0;
            int outputHeight = hasOutput ? output.ClientSize.Height : 0;
            var planes = CaptureHudPlanes(native);
            long epoch = _hudRasterEpoch;
            ulong rasterUploads = DamagePresentation.Uploads;
            ulong rasterUploadedBytes = DamagePresentation.UploadedBytes;
            bool hudCostEffective = _hudCostProfiling;
            string defaultRoute = ResolveCompositorRoute();
            bool eligibleForTrigger = _active && !_viewportHeld && !_faulted && ready && !_recoveryCover
                && !_disposed && !_owner.IsDisposed && _owner.Visible
                && _owner.WindowState != FormWindowState.Minimized
                && hasOutput && _surface.IsPresented;
            bool includeSourceCounters = DevSwfBackend.Enabled
                || (DevSwfBackend.CanChoose && Environment.GetEnvironmentVariable("CF7_DEV_WAVE_TRACE") == "1");

            // ReadWorldGap consumes the native longest-gap window. Reuse that
            // same sample even when profiling and focus tracing are disabled.
            NativeCompositorSession.WorldGapStats? observedGap = null;
            NativeCompositorSession.PostprocessStats? observedPost = null;
            ProcessCompositorDiagnosticsSample(
                stats,
                ready,
                advancing,
                nowMs,
                scene,
                outputWidth,
                outputHeight,
                rasterUploads,
                rasterUploadedBytes,
                hudCostEffective,
                defaultRoute,
                eligibleForTrigger,
                _lighting.LastReadyLight,
                _appliedHeight,
                _everReady,
                _frameAdvancing,
                native.CaptureGeneration,
                FocusTrace.Enabled,
                includeSourceCounters,
                ref _lastDiagPresentedCount,
                () => native.ReadTiming(),
                () => observedGap = native.ReadWorldGap(),
                () => native.ReadPresentationDiag(),
                () => native.ReadDevPacingLog(),
                () => native.ReadSource(),
                () => (observedPost = native.ReadPostprocess()).Value,
                () => native.ReadCasStage(),
                (eventName, tier, qpcTicks, tid, payloadBuilder, highPriority) =>
                    LogManager.EnqueuePerfEvent(eventName, tier, qpcTicks, tid,
                        planes != null && eventName == "compositor_timing"
                            ? () => WithHudPlanes(payloadBuilder(), planes, epoch)
                            : payloadBuilder, highPriority),
                (intervalMaxMs, submitP95Ms, presentP95Ms, longestNoNewWorldMs, sceneInt, route, presentedSerialChanged, eligible) =>
                    FlightRecorderRing.Default.RecordCompositorSample(
                        intervalMaxMs, submitP95Ms, presentP95Ms, longestNoNewWorldMs,
                        sceneInt, route, presentedSerialChanged, eligible),
                (name, data) => FocusTrace.Record(name, data),
                LogManager.Log,
                ReportDiagException);
            DisplayMonitor.Observe(nowMs, stats.Adapter, eligibleForTrigger ? observedGap : null,
                observedPost, outputWidth, outputHeight);
            if(DevSwfBackend.GpuRoot)native.EmitRootPacing(scene);
        }
        catch (Exception error)
        {
            ReportDiagException("outer", error);
        }
    }

    private void ReportDiagException(string stage, Exception error)
    {
        if (error == null) return;
        string key = stage + ":" + error.GetType().Name;
        if (string.Equals(_lastDiagErrorType, key, StringComparison.Ordinal)) return;
        _lastDiagErrorType = key;
        try
        {
            LogManager.Log("event=world_compositor_diag_error stage=" + stage + " error=" + error.GetType().Name
                + " message=" + error.Message);
        }
        catch
        {
            // Never allow diagnostic error reporting to fault rendering.
        }
    }

    internal static void ProcessCompositorDiagnosticsSample(
        NativeCompositorSession.Stats stats,
        bool ready,
        bool advancing,
        double nowMs,
        long scene,
        int outputWidth,
        int outputHeight,
        ulong rasterUploads,
        ulong rasterUploadedBytes,
        bool hudCostEffective,
        string defaultRoute,
        bool eligibleForTrigger,
        double lastReadyLight,
        int appliedHeight,
        bool everReady,
        bool frameAdvancing,
        ulong captureGeneration,
        bool focusTraceEnabled,
        bool includeSourceCounters,
        ref ulong lastDiagPresentedCount,
        Func<NativeCompositorSession.TimingStats?> readTiming,
        Func<NativeCompositorSession.WorldGapStats?> readWorldGap,
        Func<NativeCompositorSession.PresentationDiagStats?> readPresentationDiag,
        Func<string> readDevPacingLog,
        Func<NativeCompositorSession.SourceCounters?> readSourceCounters,
        Func<NativeCompositorSession.PostprocessStats> readPostprocess,
        Func<NativeCompositorSession.CasStageStats> readCasStage,
        Action<string, int, long, int, Func<JObject>, bool> enqueuePerfEvent,
        Action<double, double, double, double, int, string, bool, bool> recordFlightSample,
        Action<string, object> recordFocusTrace,
        Action<string> writeLog,
        Action<string, Exception> onError)
    {
        NativeCompositorSession.TimingStats? timing = null;
        try { timing = readTiming?.Invoke(); }
        catch (Exception ex) { onError?.Invoke("read_timing", ex); }

        NativeCompositorSession.WorldGapStats? gap = null;
        try { gap = readWorldGap?.Invoke(); }
        catch (Exception ex) { onError?.Invoke("read_world_gap", ex); }

        // M10: ProbeGetPresentationDiagStats calls Signal() in native code; only poll when
        // the HUD cost sampling epoch is actively running (_hudCostProfiling == true).
        NativeCompositorSession.PresentationDiagStats? presDiag = null;
        if (hudCostEffective)
        {
            try { presDiag = readPresentationDiag?.Invoke(); }
            catch (Exception ex) { onError?.Invoke("read_presentation_diag", ex); }
        }

        // Preserve the native route even on a configuration mismatch. A missing
        // export must never manufacture zero WGC attempts or a successful GPU arm.
        string route = gap?.Route switch
        {
            0u => "wgc",
            1u => "visual_only",
            2u => "gpu_world",
            null => string.IsNullOrEmpty(defaultRoute) ? "wgc" : defaultRoute,
            _ => "unknown"
        };
        NativeCompositorSession.SourceCounters? source = null;
        if (includeSourceCounters)
        {
            try { source = readSourceCounters?.Invoke(); }
            catch (Exception ex) { onError?.Invoke("source_counters", ex); }
        }
        NativeCompositorSession.PostprocessStats? postprocess = null;
        NativeCompositorSession.CasStageStats? casStage = null;
        try { postprocess = readPostprocess?.Invoke(); }
        catch (Exception ex) { onError?.Invoke("read_postprocess", ex); }
        try { casStage = readCasStage?.Invoke(); }
        catch (Exception ex) { onError?.Invoke("read_cas_stage", ex); }

        bool presentedSerialChanged = stats.Presented != lastDiagPresentedCount;
        lastDiagPresentedCount = stats.Presented;

        double sourceFrameAgeMs = stats.LastFrameQpcMs > 0 ? nowMs - stats.LastFrameQpcMs : -1.0;
        double lastPresentAgeMs = timing.HasValue && timing.Value.LastPresentQpcMs > 0
            ? nowMs - timing.Value.LastPresentQpcMs
            : -1.0;
        double? longestNoNewWorldMs = gap.HasValue ? SanitizeMs(gap.Value.WindowLongestGapMs) : null;

        // M02: Capture only value types and immutable strings before enqueueing async JSON build.
        var capturedStats = stats;
        var capturedTiming = timing;
        var capturedGap = gap;
        var capturedPresDiag = hudCostEffective ? presDiag : null;
        long qpcTicks = Stopwatch.GetTimestamp();
        int tid = Environment.CurrentManagedThreadId;

        try
        {
            enqueuePerfEvent?.Invoke(
                "compositor_timing",
                1,
                qpcTicks,
                tid,
                () => BuildCompositorTimingPayload(
                    route,
                    scene,
                    ready,
                    advancing,
                    capturedStats,
                    outputWidth,
                    outputHeight,
                    capturedTiming,
                    capturedGap,
                    sourceFrameAgeMs,
                    lastPresentAgeMs,
                    rasterUploads,
                    rasterUploadedBytes,
                    hudCostEffective,
                    capturedPresDiag,
                    captureGeneration,
                    source,
                    postprocess,
                    casStage),
                false);
        }
        catch (Exception ex)
        {
            onError?.Invoke("enqueue_compositor_timing", ex);
        }

        try
        {
            int sceneInt = scene > int.MaxValue ? int.MaxValue : scene < int.MinValue ? int.MinValue : (int)scene;
            recordFlightSample?.Invoke(
                timing?.IntervalMaxMs ?? 0.0,
                timing?.SubmitP95Ms ?? 0.0,
                timing?.PresentP95Ms ?? 0.0,
                longestNoNewWorldMs ?? 0.0,
                sceneInt,
                route,
                presentedSerialChanged,
                eligibleForTrigger);
        }
        catch (Exception ex)
        {
            onError?.Invoke("flight_recorder", ex);
        }

        if (focusTraceEnabled && timing.HasValue)
        {
            try
            {
                var sample = timing.Value;
                recordFocusTrace?.Invoke("world.presentation_timing", new
                {
                    scene = scene != 0 ? (long?)scene : null,
                    ready,
                    advancing,
                    compositorRoute = route,
                    gapRoute = capturedGap?.Route,
                    sourceMode = source?.Mode,
                    wgcSessionAttempts = source?.WgcSessionAttempts,
                    wgcConsumed = source?.WgcConsumed,
                    gpuConsumed = source?.GpuConsumed,
                    sourceFrameAgeMs,
                    presented = sample.Presented,
                    count = sample.Count,
                    intervalCount = sample.IntervalCount,
                    freshCount = sample.FreshCount,
                    lastPresentAgeMs,
                    intervalP50Ms = sample.IntervalP50Ms,
                    intervalP95Ms = sample.IntervalP95Ms,
                    intervalP99Ms = sample.IntervalP99Ms,
                    intervalMaxMs = sample.IntervalMaxMs,
                    submitP95Ms = sample.SubmitP95Ms,
                    presentP95Ms = sample.PresentP95Ms,
                    freshAgeP95Ms = sample.FreshAgeP95Ms,
                    worldGapAvailable = gap.HasValue,
                    longestNoNewWorldMs,
                    physicalScanoutVerified = false,
                    rasterUploads,
                    rasterUploadedBytes
                });
            }
            catch (Exception ex)
            {
                onError?.Invoke("focus_trace", ex);
            }
        }

        try
        {
            if (readDevPacingLog?.Invoke() is { } pacingLog)
                writeLog?.Invoke(pacingLog);
        }
        catch (Exception ex)
        {
            onError?.Invoke("dev_pacing", ex);
        }

        if (includeSourceCounters)
        {
            try
            {
                if (source is { } sourceCounts)
                {
                    string inputMode = sourceCounts.Mode switch
                    {
                        1 => "shared",
                        2 => "wgc_fallback",
                        3 => "texture_only",
                        4 => "wgc_probe",
                        5 => "visual_submit",
                        6 => "gpu_world",
                        0 => "wgc",
                        _ => "unknown"
                    };
                    string reason = sourceCounts.Reason switch
                    {
                        0 => "ok",
                        1 => "missing",
                        2 => "waiting",
                        3 => "invalid",
                        4 => "size",
                        5 => "stale",
                        6 => "failed",
                        7 => "geometry",
                        _ => "unknown"
                    };
                    writeLog?.Invoke("event=world_compositor_source mode=" + inputMode + " reason=" + reason
                        + " wgcFrames=" + sourceCounts.WgcFrames + " wgcConsumed=" + sourceCounts.WgcConsumed
                        + " wgcDiscarded=" + (sourceCounts.WgcFrames - sourceCounts.WgcConsumed)
                        + " gpuFrames=" + sourceCounts.GpuFrames + " gpuConsumed=" + sourceCounts.GpuConsumed
                        + " gpuDiscarded=" + sourceCounts.GpuDiscarded + " generation=" + sourceCounts.Generation
                        + " seq=" + sourceCounts.Sequence + " content=" + sourceCounts.Width + "x" + sourceCounts.Height
                        + " freshPresent=" + sourceCounts.FreshPresents + " repeatPresent=" + sourceCounts.RepeatPresents
                        + " fallbacks=" + sourceCounts.Fallbacks + " failures=" + sourceCounts.Failures
                        + " wgcSessionAttempts=" + sourceCounts.WgcSessionAttempts);
                }
            }
            catch (Exception ex)
            {
                onError?.Invoke("source_counters", ex);
            }
        }

        try
        {
            string longestGapText = longestNoNewWorldMs.HasValue
                ? longestNoNewWorldMs.Value.ToString("F1", CultureInfo.InvariantCulture)
                : "na";

            writeLog?.Invoke(string.Format(
                CultureInfo.InvariantCulture,
                "event=world_compositor_frame received={0} presented={1} size={2}x{3} ageMs={4:F1} submitMs={5:F3} presentMs={6:F3} cpuReadbacks={7} adapter={8} light={9:F3} sourceHeight={10} output={11}x{12} everReady={13} advancing={14} nativeState={15} captureGeneration={16} nativeStage={17} casApplied={18} casStage={19} casSharpness={20:F3} casScale={21:F3} route={22} longestNoNewWorldMs={23}",
                stats.Received,
                stats.Presented,
                stats.Width,
                stats.Height,
                sourceFrameAgeMs,
                stats.SubmitMs,
                stats.PresentMs,
                stats.CpuReadbacks,
                stats.Adapter,
                lastReadyLight,
                appliedHeight,
                outputWidth,
                outputHeight,
                everReady,
                frameAdvancing,
                stats.State,
                captureGeneration,
                stats.Message,
                postprocess?.CasEnabled ?? 0u,
                casStage?.AppliedStage ?? 0u,
                postprocess?.AppliedSharpness ?? 0f,
                postprocess?.InputScale ?? 0f,
                route,
                longestGapText));
        }
        catch (Exception ex)
        {
            onError?.Invoke("world_compositor_frame", ex);
        }
    }

    internal static JObject BuildCompositorTimingPayload(
        string route,
        long scene,
        bool ready,
        bool advancing,
        NativeCompositorSession.Stats stats,
        int outputWidth,
        int outputHeight,
        NativeCompositorSession.TimingStats? timing,
        NativeCompositorSession.WorldGapStats? gap,
        double sourceFrameAgeMs,
        double lastPresentAgeMs,
        ulong rasterUploads,
        ulong rasterUploadedBytes,
        bool hudCostEffective,
        NativeCompositorSession.PresentationDiagStats? presentationDiag,
        ulong captureGeneration,
        NativeCompositorSession.SourceCounters? source,
        NativeCompositorSession.PostprocessStats? postprocess,
        NativeCompositorSession.CasStageStats? casStage)
    {
        return new JObject
        {
            ["compositorRoute"] = route,
            ["gapRoute"] = gap?.Route,
            ["captureGeneration"] = captureGeneration,
            ["sourceMode"] = source?.Mode,
            ["sourceReason"] = source?.Reason,
            ["sourceGeneration"] = source?.Generation,
            ["sourceSequence"] = source?.Sequence,
            ["wgcSessionAttempts"] = source?.WgcSessionAttempts,
            ["wgcFrames"] = source?.WgcFrames,
            ["wgcConsumed"] = source?.WgcConsumed,
            ["gpuFrames"] = source?.GpuFrames,
            ["gpuConsumed"] = source?.GpuConsumed,
            ["gpuDiscarded"] = source?.GpuDiscarded,
            ["sourceFallbacks"] = source?.Fallbacks,
            ["sourceFailures"] = source?.Failures,
            ["casEnabled"] = postprocess.HasValue ? (JToken)(postprocess.Value.CasEnabled != 0) : JValue.CreateNull(),
            ["casSharpness"] = postprocess?.AppliedSharpness,
            ["casStage"] = casStage?.AppliedStage,
            ["feedbackEnabled"] = postprocess.HasValue ? (JToken)(postprocess.Value.FeedbackEnabled != 0) : JValue.CreateNull(),
            ["feedbackHistoryValid"] = postprocess.HasValue ? (JToken)(postprocess.Value.HistoryValid != 0) : JValue.CreateNull(),
            ["feedbackHistoryWeight"] = postprocess?.HistoryWeight,
            ["scene"] = scene,
            ["ready"] = ready,
            ["advancing"] = advancing,
            ["received"] = stats.Received,
            ["presented"] = stats.Presented,
            ["superseded"] = stats.Superseded,
            ["cpuReadbacks"] = stats.CpuReadbacks,
            ["width"] = stats.Width,
            ["height"] = stats.Height,
            ["outputWidth"] = outputWidth,
            ["outputHeight"] = outputHeight,
            ["count"] = timing?.Count ?? 0u,
            ["intervalCount"] = timing?.IntervalCount ?? 0u,
            ["freshCount"] = timing?.FreshCount ?? 0u,
            ["intervalP50Ms"] = SanitizeMs(timing?.IntervalP50Ms ?? 0.0),
            ["intervalP95Ms"] = SanitizeMs(timing?.IntervalP95Ms ?? 0.0),
            ["intervalP99Ms"] = SanitizeMs(timing?.IntervalP99Ms ?? 0.0),
            ["intervalMaxMs"] = SanitizeMs(timing?.IntervalMaxMs ?? 0.0),
            ["submitP95Ms"] = SanitizeMs(timing?.SubmitP95Ms ?? 0.0),
            ["presentP95Ms"] = SanitizeMs(timing?.PresentP95Ms ?? 0.0),
            ["freshAgeP95Ms"] = SanitizeMs(timing?.FreshAgeP95Ms ?? 0.0),
            ["lastPresentAgeMs"] = SanitizeAgeMs(lastPresentAgeMs),
            ["sourceFrameAgeMs"] = SanitizeAgeMs(sourceFrameAgeMs),
            ["worldGapAvailable"] = gap.HasValue,
            ["freshWorldFrames"] = gap.HasValue ? (JToken)gap.Value.FreshWorldFrames : JValue.CreateNull(),
            ["repeatPresents"] = gap.HasValue ? (JToken)gap.Value.RepeatPresents : JValue.CreateNull(),
            ["longestNoNewWorldMs"] = gap.HasValue ? (JToken)SanitizeMs(gap.Value.WindowLongestGapMs) : JValue.CreateNull(),
            ["sessionLongestNoNewWorldMs"] = gap.HasValue ? (JToken)SanitizeMs(gap.Value.SessionLongestGapMs) : JValue.CreateNull(),
            ["currentNoNewWorldMs"] = gap.HasValue ? (JToken)SanitizeMs(gap.Value.CurrentNoNewWorldMs) : JValue.CreateNull(),
            ["noNewWorldOver67"] = gap.HasValue ? (JToken)gap.Value.Over67Count : JValue.CreateNull(),
            ["noNewWorldOver100"] = gap.HasValue ? (JToken)gap.Value.Over100Count : JValue.CreateNull(),
            ["noNewWorldOver250"] = gap.HasValue ? (JToken)gap.Value.Over250Count : JValue.CreateNull(),
            ["excess67MsTotal"] = gap.HasValue ? (JToken)SanitizeMs(gap.Value.Excess67MsTotal) : JValue.CreateNull(),
            ["rasterUploads"] = rasterUploads,
            ["rasterUploadedBytes"] = rasterUploadedBytes,
            ["physicalScanoutVerified"] = false,
            ["hudCostEffective"] = hudCostEffective,
            ["presentationDiag"] = hudCostEffective && presentationDiag.HasValue
                ? BuildPresentationDiagPayload(presentationDiag.Value)
                : JValue.CreateNull()
        };
    }

    internal static JObject BuildPresentationDiagPayload(NativeCompositorSession.PresentationDiagStats d) => new JObject
    {
        ["enabled"] = d.Enabled != 0,
        ["retainedWorldPreBlit"] = d.RetainedWorldPreBlit,
        ["retainedShakeBlitActive"] = d.RetainedShakeBlitActive,
        ["completed"] = d.Completed,
        ["activeBlitSamples"] = d.ActiveBlitSamples,
        ["zeroBypassSamples"] = d.ZeroBypassSamples,
        ["worldPreBlitMsTotal"] = SanitizeMs(d.WorldPreBlitMsTotal),
        ["worldPreBlitP50Ms"] = SanitizeMs(d.WorldPreBlitP50Ms),
        ["worldPreBlitP95Ms"] = SanitizeMs(d.WorldPreBlitP95Ms),
        ["worldPreBlitP99Ms"] = SanitizeMs(d.WorldPreBlitP99Ms),
        ["shakeBlitActiveMsTotal"] = SanitizeMs(d.ShakeBlitActiveMsTotal),
        ["shakeBlitActiveP50Ms"] = SanitizeMs(d.ShakeBlitActiveP50Ms),
        ["shakeBlitActiveP95Ms"] = SanitizeMs(d.ShakeBlitActiveP95Ms),
        ["shakeBlitActiveP99Ms"] = SanitizeMs(d.ShakeBlitActiveP99Ms),
        ["shakeBlitBypassMsTotal"] = SanitizeMs(d.ShakeBlitBypassMsTotal),
        ["shakeStageCreates"] = d.ShakeStageCreates,
        ["shakeStageAllocFails"] = d.ShakeStageAllocFails,
        ["shakeStageCreateCpuMsTotal"] = SanitizeMs(d.ShakeStageCreateCpuMsTotal),
        ["shakeStageCreateCpuMaxMs"] = SanitizeMs(d.ShakeStageCreateCpuMaxMs),
        ["bulletHistoryDraws"] = d.BulletHistoryDraws,
        ["bulletBatchesUploaded"] = d.BulletBatchesUploaded,
        ["bulletUploadBytes"] = d.BulletUploadBytes,
        ["rayDraws"] = d.RayDraws,
        ["rayBatchesUploaded"] = d.RayBatchesUploaded,
        ["rayUploadBytes"] = d.RayUploadBytes,
        ["wakeFreshSource"] = d.WakeFreshSource,
        ["wakeHudVersion"] = d.WakeHudVersion,
        ["wakeShake"] = d.WakeShake,
        ["wakeFrozenPresenceOnly"] = d.WakeFrozenPresenceOnly,
        ["wakeOther"] = d.WakeOther
    };

    private static double SanitizeMs(double value) =>
        double.IsFinite(value) && value >= 0.0 ? Math.Round(value, 3) : 0.0;

    private static double SanitizeAgeMs(double value) =>
        double.IsFinite(value) ? Math.Round(value, 3) : -1.0;
}
