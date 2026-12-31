using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
using CF7Launcher.Diagnostic;
using CF7Launcher.Guardian;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Diagnostic
{
    public sealed class UiFreezeProbeTests
    {
        [Fact]
        public void UiActivityCounters_IncrementsAndSnapshotDeltaAreNonMutating()
        {
            var before = UiActivityCounters.Snapshot();

            UiActivityCounters.IncWebMessageViewportMetrics();
            for (int i = 0; i < 2; i++) UiActivityCounters.IncWebMessageCursorFeedback();
            for (int i = 0; i < 3; i++) UiActivityCounters.IncWebMessageInteractiveRect();
            for (int i = 0; i < 4; i++) UiActivityCounters.IncWebMessageOther();
            for (int i = 0; i < 5; i++) UiActivityCounters.IncWebOverlayWmPaint();
            for (int i = 0; i < 6; i++) UiActivityCounters.IncWebOverlayBeginInvoke();
            for (int i = 0; i < 7; i++) UiActivityCounters.IncCompositorTicks();

            var after1 = UiActivityCounters.Snapshot();
            var after2 = UiActivityCounters.Snapshot();
            var delta = after1.DeltaSince(before);

            Assert.Equal(1, delta.WebMessageViewportMetrics);
            Assert.Equal(2, delta.WebMessageCursorFeedback);
            Assert.Equal(3, delta.WebMessageInteractiveRect);
            Assert.Equal(4, delta.WebMessageOther);
            Assert.Equal(5, delta.WebOverlayWmPaint);
            Assert.Equal(6, delta.WebOverlayBeginInvoke);
            Assert.Equal(7, delta.CompositorTicks);

            // Second snapshot without new increments must have zero delta (non-mutating read).
            var zeroDelta = after2.DeltaSince(after1);
            Assert.Equal(0, zeroDelta.WebMessageViewportMetrics);
            Assert.Equal(0, zeroDelta.CompositorTicks);

            JObject json = delta.ToJson();
            Assert.Equal(1L, (long)json["webMsgViewportMetrics"]);
            Assert.Equal(2L, (long)json["webMsgCursorFeedback"]);
            Assert.Equal(3L, (long)json["webMsgInteractiveRect"]);
            Assert.Equal(4L, (long)json["webMsgOther"]);
            Assert.Equal(5L, (long)json["webOverlayWmPaint"]);
            Assert.Equal(6L, (long)json["webOverlayBeginInvoke"]);
            Assert.Equal(7L, (long)json["compositorTicks"]);
        }

        [Fact]
        public void TryDispatchQueueProbe_UncreatedOrDisposedControl_NeverSticksTicket()
        {
            using var uncreated = new Control();
            Assert.False(uncreated.IsHandleCreated);

            using var probeUncreated = new UiFreezeProbe(
                () => IntPtr.Zero,
                () => IntPtr.Zero,
                () => Environment.TickCount,
                () => false,
                uncreated,
                new AppActivationState(),
                () => "Session");

            Assert.False(probeUncreated.TryDispatchQueueProbeForTests(2500));
            Assert.Equal(0L, probeUncreated.ActiveTicketIdForTests);

            var disposed = new Control();
            disposed.Dispose();

            using var probeDisposed = new UiFreezeProbe(
                () => IntPtr.Zero,
                () => IntPtr.Zero,
                () => Environment.TickCount,
                () => false,
                disposed,
                new AppActivationState(),
                () => "Session");

            Assert.False(probeDisposed.TryDispatchQueueProbeForTests(2500));
            Assert.Equal(0L, probeDisposed.ActiveTicketIdForTests);
        }

        [Fact]
        public void TryDispatchQueueProbe_SeparateCatchClausesReleaseTicketOnInvalidOperationAndObjectDisposed()
        {
            using var probe = new UiFreezeProbe(
                () => IntPtr.Zero,
                () => IntPtr.Zero,
                () => Environment.TickCount,
                () => false,
                null,
                new AppActivationState(),
                () => "Session");

            probe.PostToUiForTests = _ => throw new InvalidOperationException("handle destroyed");
            Assert.False(probe.TryDispatchQueueProbeForTests(2500));
            Assert.Equal(0L, probe.ActiveTicketIdForTests);

            probe.PostToUiForTests = _ => throw new ObjectDisposedException("Control");
            Assert.False(probe.TryDispatchQueueProbeForTests(2500));
            Assert.Equal(0L, probe.ActiveTicketIdForTests);

            // Ticket slot must still be acquirable after prior failures.
            Action captured = null;
            probe.PostToUiForTests = cb => captured = cb;
            Assert.True(probe.TryDispatchQueueProbeForTests(2500));
            Assert.NotEqual(0L, probe.ActiveTicketIdForTests);
            Assert.NotNull(captured);
        }

        [Fact]
        public void TryDispatchQueueProbe_SingleFlightEmitsPendingAndThenCompletesWithRtt()
        {
            long fakeQpc = Stopwatch.Frequency * 10;
            var emitted = new List<(string EventName, int Tier, bool HighPriority, JObject Payload)>();
            var callbacks = new List<Action>();

            using var probe = new UiFreezeProbe(
                () => IntPtr.Zero,
                () => IntPtr.Zero,
                () => Environment.TickCount,
                () => false,
                null,
                new AppActivationState(),
                () => "Session");

            probe.QpcNowForTests = () => fakeQpc;
            probe.PostToUiForTests = cb => callbacks.Add(cb);
            probe.EmitSinkForTests = (name, tier, _, _, build, hp) => emitted.Add((name, tier, hp, build()));

            Assert.True(probe.TryDispatchQueueProbeForTests(2400));
            long firstTicket = probe.ActiveTicketIdForTests;
            Assert.NotEqual(0L, firstTicket);
            Assert.Single(callbacks);

            // Advance 1.25s while first ticket is still pending -> single-flight blocks second BeginInvoke.
            fakeQpc += (long)(Stopwatch.Frequency * 1.25);
            Assert.False(probe.TryDispatchQueueProbeForTests(3650));
            Assert.Single(callbacks);
            Assert.Equal(firstTicket, probe.ActiveTicketIdForTests);

            Assert.Single(emitted);
            Assert.Equal("freeze_probe", emitted[0].EventName);
            Assert.Equal(2, emitted[0].Tier);
            Assert.True(emitted[0].HighPriority);
            Assert.Equal("queue_probe_pending", (string)emitted[0].Payload["phase"]);
            Assert.Equal(firstTicket, (long)emitted[0].Payload["ticketId"]);
            Assert.InRange((double)emitted[0].Payload["probePendingMs"], 1249.0, 1251.0);

            // Advance 0.05s and complete the callback -> emits queue_probe with RTT ~1300ms and clears ticket.
            fakeQpc += (long)(Stopwatch.Frequency * 0.05);
            callbacks[0]();

            Assert.Equal(0L, probe.ActiveTicketIdForTests);
            Assert.Equal(2, emitted.Count);
            Assert.Equal("queue_probe", (string)emitted[1].Payload["phase"]);
            Assert.Equal(firstTicket, (long)emitted[1].Payload["ticketId"]);
            Assert.InRange((double)emitted[1].Payload["probeRttMs"], 1299.0, 1301.0);
            Assert.NotEqual(JTokenType.Null, emitted[1].Payload["queueStatusHiWord"].Type);
            Assert.NotNull(emitted[1].Payload["silentCounters"]?["delta"]);
            Assert.NotNull(emitted[1].Payload["silentCounters"]?["total"]);
        }

        [Fact]
        public void Stop_BumpsGenerationAndIgnoresStaleCallback()
        {
            var emitted = new List<JObject>();
            Action staleCallback = null;

            using var probe = new UiFreezeProbe(
                () => IntPtr.Zero,
                () => IntPtr.Zero,
                () => Environment.TickCount,
                () => false,
                null,
                new AppActivationState(),
                () => "Session");

            probe.PostToUiForTests = cb => staleCallback = cb;
            probe.EmitSinkForTests = (_, _, _, _, build, _) => emitted.Add(build());

            long genBefore = probe.ProbeGenerationForTests;
            Assert.True(probe.TryDispatchQueueProbeForTests(2500));
            Assert.NotNull(staleCallback);

            probe.Stop();
            Assert.True(probe.ProbeGenerationForTests > genBefore);
            Assert.Equal(0L, probe.ActiveTicketIdForTests);

            // Late callback from prior generation must exit without emitting.
            staleCallback();
            Assert.Empty(emitted);
        }

        [Fact]
        public void RealStaControl_DispatchesBeginInvokeQueueProbeAndReadsLiveState()
        {
            Form staForm = null;
            IntPtr staHwnd = IntPtr.Zero;
            using var formReady = new ManualResetEventSlim(false);
            using var probeCompleted = new ManualResetEventSlim(false);
            JObject capturedPayload = null;
            int capturedTier = 0;
            bool capturedHighPriority = false;

            var staThread = new Thread(() =>
            {
                staForm = new Form
                {
                    ShowInTaskbar = false,
                    FormBorderStyle = FormBorderStyle.None,
                    Size = new System.Drawing.Size(16, 16),
                    Opacity = 0
                };
                staForm.Load += (_, _) =>
                {
                    staHwnd = staForm.Handle;
                    formReady.Set();
                };
                Application.Run(staForm);
            });
            staThread.SetApartmentState(ApartmentState.STA);
            staThread.IsBackground = true;
            staThread.Start();

            try
            {
                Assert.True(formReady.Wait(5000), "STA form failed to load within 5s");

                var activation = new AppActivationState();
                using var worldReg = UiFreezeProbe.RegisterWorldDiagnostics(
                    () => new WorldProbeState(staHwnd, recoveryCover: true, recoveryWaiting: true, recoveryWaitReason: "GeometryInvalid"));
                using var overlayReg = UiFreezeProbe.RegisterWebOverlayHwnd(() => staHwnd);

                using var probe = new UiFreezeProbe(
                    () => staHwnd,
                    () => IntPtr.Zero,
                    () => Environment.TickCount,
                    () => false,
                    staForm,
                    activation,
                    () => "Session");

                probe.EmitSinkForTests = (name, tier, _, _, build, hp) =>
                {
                    if (name == "freeze_probe")
                    {
                        var payload = build();
                        if ((string)payload["phase"] == "queue_probe")
                        {
                            capturedPayload = payload;
                            capturedTier = tier;
                            capturedHighPriority = hp;
                            probeCompleted.Set();
                        }
                    }
                };

                Assert.True(probe.TryDispatchQueueProbeForTests(2600));
                Assert.True(probeCompleted.Wait(5000), "BeginInvoke queue probe callback did not complete on STA thread");

                Assert.Equal(2, capturedTier);
                Assert.True(capturedHighPriority);
                Assert.NotNull(capturedPayload);
                Assert.Equal("queue_probe", (string)capturedPayload["phase"]);
                Assert.True((double)capturedPayload["probeRttMs"] >= 0.0);
                Assert.NotEqual(JTokenType.Null, capturedPayload["queueStatusHiWord"].Type);
                Assert.Equal(JTokenType.Boolean, capturedPayload["dirtyGuardian"].Type);
                Assert.Equal(JTokenType.Boolean, capturedPayload["dirtyWorld"].Type);
                Assert.Equal(JTokenType.Boolean, capturedPayload["dirtyWebOverlay"].Type);
                Assert.Equal("Session", (string)capturedPayload["sessionForegroundOwnership"]);
                Assert.True((bool)capturedPayload["recoveryCover"]);
                Assert.True((bool)capturedPayload["recoveryWaiting"]);
                Assert.Equal("GeometryInvalid", (string)capturedPayload["recoveryWaitReason"]);
                Assert.Equal(0L, probe.ActiveTicketIdForTests);
            }
            finally
            {
                if (staForm != null && !staForm.IsDisposed && staForm.IsHandleCreated)
                {
                    try { staForm.BeginInvoke(new Action(() => staForm.Close())); }
                    catch { }
                }
                staThread.Join(3000);
            }
        }

        [Theory]
        [InlineData("Session", true, true, false, false)]
        [InlineData("Session", false, true, false, true)]
        [InlineData("Session", false, false, true, true)]
        [InlineData("Flash", false, false, true, true)]
        [InlineData("Core", true, true, false, false)]
        [InlineData("External", true, true, true, true)]
        [InlineData("External", false, true, false, false)]
        [InlineData("External", false, false, false, false)]
        [InlineData("Null", false, false, false, false)]
        [InlineData("Unknown", true, false, false, false)]
        public void ComputeActivationDrift_DistinguishesSessionOwnershipAndDebounce(
            string sessionFg,
            bool rawAppActive,
            bool presentationActive,
            bool expectedSessionDrift,
            bool expectedRawDrift)
        {
            UiFreezeProbe.ComputeActivationDrift(
                sessionFg,
                rawAppActive,
                presentationActive,
                out bool sessionDrift,
                out bool rawNotificationDrift);

            Assert.Equal(expectedSessionDrift, sessionDrift);
            Assert.Equal(expectedRawDrift, rawNotificationDrift);
        }

        [Fact]
        public void StaticProviderRegistrations_DisposeSafelyWithoutClobberingReplacement()
        {
            var r1 = UiFreezeProbe.RegisterWorldDiagnostics(
                () => new WorldProbeState(new IntPtr(0x1111), true, false, "Initial"));
            Assert.Equal(new IntPtr(0x1111), UiFreezeProbe.ReadWorldDiagnosticsSafe().SurfaceHwnd);

            var r2 = UiFreezeProbe.RegisterWorldDiagnostics(
                () => new WorldProbeState(new IntPtr(0x2222), false, true, "GeometryInvalid"));
            Assert.Equal(new IntPtr(0x2222), UiFreezeProbe.ReadWorldDiagnosticsSafe().SurfaceHwnd);

            // Disposing older registration must not unregister the newer active provider.
            r1.Dispose();
            Assert.Equal(new IntPtr(0x2222), UiFreezeProbe.ReadWorldDiagnosticsSafe().SurfaceHwnd);

            r2.Dispose();
            Assert.Equal(IntPtr.Zero, UiFreezeProbe.ReadWorldDiagnosticsSafe().SurfaceHwnd);

            var o1 = UiFreezeProbe.RegisterWebOverlayHwnd(() => new IntPtr(0x3333));
            var o2 = UiFreezeProbe.RegisterWebOverlayHwnd(() => new IntPtr(0x4444));
            o1.Dispose();
            Assert.Equal(new IntPtr(0x4444), UiFreezeProbe.ReadWebOverlayHwndSafe());
            o2.Dispose();
            Assert.Equal(IntPtr.Zero, UiFreezeProbe.ReadWebOverlayHwndSafe());

            var t1 = UiFreezeProbe.RegisterSceneTransitionDiagnostics(
                () => new SceneTransitionProbeState(true, "cover", 12.5));
            Assert.True(UiFreezeProbe.TryReadSceneTransitionDiagnosticsSafe(out var s1));
            Assert.True(s1.TransitionActive);
            Assert.Equal("cover", s1.TransitionPhase);
            Assert.Equal(12.5, s1.LastTransitionTimerTickAgeMs);

            var t2 = UiFreezeProbe.RegisterSceneTransitionDiagnostics(
                () => new SceneTransitionProbeState(true, "reveal", 45.25));
            Assert.True(UiFreezeProbe.TryReadSceneTransitionDiagnosticsSafe(out var s2));
            Assert.Equal("reveal", s2.TransitionPhase);
            Assert.Equal(45.25, s2.LastTransitionTimerTickAgeMs);

            // Disposing older registration must not unregister the newer active provider.
            t1.Dispose();
            Assert.True(UiFreezeProbe.TryReadSceneTransitionDiagnosticsSafe(out var s2Still));
            Assert.Equal("reveal", s2Still.TransitionPhase);

            t2.Dispose();
            Assert.False(UiFreezeProbe.TryReadSceneTransitionDiagnosticsSafe(out var sAfter));
            Assert.False(sAfter.TransitionActive);
            Assert.Null(sAfter.TransitionPhase);
            Assert.Null(sAfter.LastTransitionTimerTickAgeMs);
        }

        [Fact]
        public void FreezeProbe_EmitsAdditiveWorldAndTransitionFieldsAcrossPhasesAndNullsWhenUnregistered()
        {
            long fakeQpc = Stopwatch.Frequency * 20;
            var emitted = new List<JObject>();
            var callbacks = new List<Action>();

            using var probe = new UiFreezeProbe(
                () => IntPtr.Zero,
                () => IntPtr.Zero,
                () => Environment.TickCount,
                () => false,
                null,
                new AppActivationState(),
                () => "Session");

            probe.QpcNowForTests = () => fakeQpc;
            probe.PostToUiForTests = cb => callbacks.Add(cb);
            probe.EmitSinkForTests = (_, _, _, _, build, _) => emitted.Add(build());

            var bgEmitMethod = typeof(UiFreezeProbe).GetMethod(
                "EmitBackgroundFreezeEvent",
                BindingFlags.NonPublic | BindingFlags.Instance);

            // 1. Unregistered providers: unavailable observations must be null, including the legacy cover flags.
            bgEmitMethod.Invoke(probe, new object[] { "stale_enter", 2400, IntPtr.Zero });
            Assert.True(probe.TryDispatchQueueProbeForTests(2500));
            fakeQpc += (long)(Stopwatch.Frequency * 0.25);
            Assert.False(probe.TryDispatchQueueProbeForTests(2750)); // emits queue_probe_pending
            callbacks[0](); // emits queue_probe

            Assert.Equal(3, emitted.Count);
            foreach (JObject payload in emitted)
            {
                Assert.Equal(JTokenType.Null, payload["recoveryCover"].Type);
                Assert.Equal(JTokenType.Null, payload["recoveryWaiting"].Type);
                Assert.Equal(JTokenType.Null, payload["recoveryCoverAgeMs"].Type);
                Assert.Equal(JTokenType.Null, payload["lastCompositorTickAgeMs"].Type);
                Assert.Equal(JTokenType.Null, payload["recoveryDemand"].Type);
                Assert.Equal(JTokenType.Null, payload["transitionActive"].Type);
                Assert.Equal(JTokenType.Null, payload["transitionPhase"].Type);
                Assert.Equal(JTokenType.Null, payload["lastTransitionTimerTickAgeMs"].Type);
            }

            emitted.Clear();
            callbacks.Clear();

            // 2. Registered providers: additive fields emitted with rounded ms across all phases.
            using (UiFreezeProbe.RegisterWorldDiagnostics(() => new WorldProbeState(
                IntPtr.Zero,
                recoveryCover: true,
                recoveryWaiting: false,
                recoveryWaitReason: "None",
                recoveryCoverAgeMs: 1234.5678,
                lastCompositorTickAgeMs: 42.1254,
                recoveryDemand: false)))
            using (UiFreezeProbe.RegisterSceneTransitionDiagnostics(() => new SceneTransitionProbeState(
                transitionActive: true,
                transitionPhase: "loading",
                lastTransitionTimerTickAgeMs: 18.7549)))
            {
                bgEmitMethod.Invoke(probe, new object[] { "stale_tick", 3000, IntPtr.Zero });
                Assert.True(probe.TryDispatchQueueProbeForTests(3100));
                fakeQpc += (long)(Stopwatch.Frequency * 0.1);
                Assert.False(probe.TryDispatchQueueProbeForTests(3200));
                callbacks[0]();
            }

            Assert.Equal(3, emitted.Count);
            Assert.Equal("stale_tick", (string)emitted[0]["phase"]);
            Assert.Equal("queue_probe_pending", (string)emitted[1]["phase"]);
            Assert.Equal("queue_probe", (string)emitted[2]["phase"]);

            foreach (JObject payload in emitted)
            {
                Assert.True((bool)payload["recoveryCover"]);
                Assert.False((bool)payload["recoveryWaiting"]);
                Assert.Equal(1234.568, (double)payload["recoveryCoverAgeMs"]);
                Assert.Equal(42.125, (double)payload["lastCompositorTickAgeMs"]);
                Assert.False((bool)payload["recoveryDemand"]);
                Assert.True((bool)payload["transitionActive"]);
                Assert.Equal("loading", (string)payload["transitionPhase"]);
                Assert.Equal(18.755, (double)payload["lastTransitionTimerTickAgeMs"]);
            }

            emitted.Clear();

            // 3. Throwing / non-finite providers remain strictly non-throwing and emit nulls.
            using (UiFreezeProbe.RegisterWorldDiagnostics(() => throw new InvalidOperationException("world boom")))
            using (UiFreezeProbe.RegisterSceneTransitionDiagnostics(() => new SceneTransitionProbeState(
                transitionActive: false,
                transitionPhase: null,
                lastTransitionTimerTickAgeMs: double.NaN)))
            {
                bgEmitMethod.Invoke(probe, new object[] { "stale_exit", 100, IntPtr.Zero });
            }

            Assert.Single(emitted);
            Assert.Equal(JTokenType.Null, emitted[0]["recoveryCover"].Type);
            Assert.Equal(JTokenType.Null, emitted[0]["recoveryWaiting"].Type);
            Assert.Equal(JTokenType.Null, emitted[0]["recoveryCoverAgeMs"].Type);
            Assert.Equal(JTokenType.Null, emitted[0]["lastCompositorTickAgeMs"].Type);
            Assert.Equal(JTokenType.Null, emitted[0]["recoveryDemand"].Type);
            Assert.False((bool)emitted[0]["transitionActive"]);
            Assert.Equal(JTokenType.Null, emitted[0]["transitionPhase"].Type);
            Assert.Equal(JTokenType.Null, emitted[0]["lastTransitionTimerTickAgeMs"].Type);

            emitted.Clear();

            // 4. Default structs (e.g. teardown race returning default after Dispose) carry HasValue=false
            //    and must emit null JSON fields instead of fabricated false booleans.
            Assert.False(default(WorldProbeState).HasValue);
            Assert.False(default(SceneTransitionProbeState).HasValue);
            using (UiFreezeProbe.RegisterWorldDiagnostics(() => default))
            using (UiFreezeProbe.RegisterSceneTransitionDiagnostics(() => default))
            {
                Assert.False(UiFreezeProbe.TryReadWorldDiagnosticsSafe(out _));
                Assert.False(UiFreezeProbe.TryReadSceneTransitionDiagnosticsSafe(out _));
                bgEmitMethod.Invoke(probe, new object[] { "stale_tick", 2600, IntPtr.Zero });
            }

            Assert.Single(emitted);
            Assert.Equal(JTokenType.Null, emitted[0]["recoveryCover"].Type);
            Assert.Equal(JTokenType.Null, emitted[0]["recoveryWaiting"].Type);
            Assert.Equal(JTokenType.Null, emitted[0]["recoveryCoverAgeMs"].Type);
            Assert.Equal(JTokenType.Null, emitted[0]["lastCompositorTickAgeMs"].Type);
            Assert.Equal(JTokenType.Null, emitted[0]["recoveryDemand"].Type);
            Assert.Equal(JTokenType.Null, emitted[0]["transitionActive"].Type);
            Assert.Equal(JTokenType.Null, emitted[0]["transitionPhase"].Type);
            Assert.Equal(JTokenType.Null, emitted[0]["lastTransitionTimerTickAgeMs"].Type);
        }

        [Fact]
        public void UiFreezeProbe_QueueProbeIsStrictlyPassiveAndPostsOnlySingleObservationCallback()
        {
            var postedCallbacks = new List<Action>();
            int worldReads = 0;
            int transitionReads = 0;

            using var worldReg = UiFreezeProbe.RegisterWorldDiagnostics(() =>
            {
                worldReads++;
                return new WorldProbeState(
                    IntPtr.Zero,
                    recoveryCover: true,
                    recoveryWaiting: true,
                    recoveryWaitReason: "GeometryInvalid",
                    recoveryCoverAgeMs: 5000.0,
                    lastCompositorTickAgeMs: 2500.0,
                    recoveryDemand: true);
            });
            using var transReg = UiFreezeProbe.RegisterSceneTransitionDiagnostics(() =>
            {
                transitionReads++;
                return new SceneTransitionProbeState(true, "reveal", 2400.0);
            });

            using var probe = new UiFreezeProbe(
                () => IntPtr.Zero,
                () => IntPtr.Zero,
                () => Environment.TickCount,
                () => false,
                null,
                new AppActivationState(),
                () => "Session");

            probe.PostToUiForTests = cb => postedCallbacks.Add(cb);
            probe.EmitSinkForTests = (_, _, _, _, build, _) => _ = build();

            // Even under high cover age & tick age with RecoveryCover && RecoveryWaiting,
            // UiFreezeProbe must only dispatch its own single observation callback (zero recovery injection).
            Assert.True(probe.TryDispatchQueueProbeForTests(4000));
            Assert.Single(postedCallbacks);
            postedCallbacks[0]();
            Assert.Single(postedCallbacks);
            Assert.Equal(1, worldReads);
            Assert.Equal(1, transitionReads);
        }

        [Fact]
        public void TryDispatchQueueProbe_UnexpectedExceptionInBeginInvoke_ReleasesTicketInFinally()
        {
            using var probe = new UiFreezeProbe(
                () => IntPtr.Zero,
                () => IntPtr.Zero,
                () => Environment.TickCount,
                () => false,
                null,
                new AppActivationState(),
                () => "Session");

            probe.PostToUiForTests = _ => throw new ApplicationException("unexpected post failure");
            Assert.Throws<ApplicationException>(() => probe.TryDispatchQueueProbeForTests(2500));
            Assert.Equal(0L, probe.ActiveTicketIdForTests);
        }

        private sealed class HandleToggleControl : Control
        {
            public void EnsureCreated() => CreateHandle();
            public void DestroyNow() => DestroyHandle();
        }

        [Fact]
        public void DispatcherHandleDestroyed_InvalidatesGenerationAndClearsOccupiedTicket()
        {
            var emitted = new List<JObject>();
            var callbacks = new List<Action>();

            using var dispatcher = new HandleToggleControl();
            dispatcher.EnsureCreated();

            using var probe = new UiFreezeProbe(
                () => dispatcher.Handle,
                () => IntPtr.Zero,
                () => Environment.TickCount,
                () => false,
                dispatcher,
                new AppActivationState(),
                () => "Session");

            probe.PostToUiForTests = cb => callbacks.Add(cb);
            probe.EmitSinkForTests = (_, _, _, _, build, _) => emitted.Add(build());

            long genBefore = probe.ProbeGenerationForTests;
            Assert.True(probe.TryDispatchQueueProbeForTests(2500));
            Assert.NotEqual(0L, probe.ActiveTicketIdForTests);
            Assert.Single(callbacks);

            // Simulate WinForms destroying the control handle while the BeginInvoke callback is still queued.
            dispatcher.DestroyNow();
            Assert.True(probe.ProbeGenerationForTests > genBefore);
            Assert.Equal(0L, probe.ActiveTicketIdForTests);

            // Discarded callback from the destroyed handle must not execute or emit stale telemetry.
            callbacks[0]();
            Assert.Empty(emitted);

            // After handle recreation, a replacement probe ticket must succeed cleanly.
            dispatcher.EnsureCreated();
            Assert.True(probe.TryDispatchQueueProbeForTests(2600));
            Assert.NotEqual(0L, probe.ActiveTicketIdForTests);
            Assert.Equal(2, callbacks.Count);

            callbacks[1]();
            Assert.Equal(0L, probe.ActiveTicketIdForTests);
            Assert.Single(emitted);
            Assert.Equal("queue_probe", (string)emitted[0]["phase"]);
        }

        [Fact]
        public void AttachHandleDestroyed_AfterDispose_DoesNotSubscribe()
        {
            using var dispatcher = new HandleToggleControl();
            dispatcher.EnsureCreated();

            var probe = new UiFreezeProbe(
                () => dispatcher.Handle,
                () => IntPtr.Zero,
                () => Environment.TickCount,
                () => false,
                dispatcher,
                new AppActivationState(),
                () => "Session");

            probe.Dispose();
            long genAfterDispose = probe.ProbeGenerationForTests;

            // Simulate a late async UI-thread attach callback arriving after Dispose().
            var attachMethod = typeof(UiFreezeProbe).GetMethod(
                "AttachHandleDestroyedOnUiThread",
                BindingFlags.NonPublic | BindingFlags.Instance);
            attachMethod.Invoke(probe, null);

            bool subscribed = (bool)typeof(UiFreezeProbe)
                .GetField("_handleDestroyedSubscribed", BindingFlags.NonPublic | BindingFlags.Instance)
                .GetValue(probe);
            Assert.False(subscribed);

            // Destroying handle must not fire OnDispatcherHandleDestroyed on the disposed probe.
            dispatcher.DestroyNow();
            Assert.Equal(genAfterDispose, probe.ProbeGenerationForTests);
        }

        [Fact]
        public void ReadCounterSnapshot_ConcurrentReadersObserveStrictlyNonNegativeDeltas()
        {
            var deltas = new System.Collections.Concurrent.ConcurrentBag<long>();
            using var probe = new UiFreezeProbe(
                () => IntPtr.Zero,
                () => IntPtr.Zero,
                () => Environment.TickCount,
                () => false,
                null,
                new AppActivationState(),
                () => "Session");

            probe.EmitSinkForTests = (_, _, _, _, build, _) =>
            {
                JObject p = build();
                JObject d = p["silentCounters"]?["delta"] as JObject;
                if (d != null)
                    deltas.Add((long)d["compositorTicks"]);
            };
            probe.PostToUiForTests = cb => cb();

            var readMethod = typeof(UiFreezeProbe).GetMethod(
                "EmitBackgroundFreezeEvent",
                BindingFlags.NonPublic | BindingFlags.Instance);

            using var cts = new CancellationTokenSource();
            var writerTask = System.Threading.Tasks.Task.Run(() =>
            {
                while (!cts.IsCancellationRequested)
                    UiActivityCounters.IncCompositorTicks();
            });
            var bgReader = System.Threading.Tasks.Task.Run(() =>
            {
                for (int i = 0; i < 200; i++)
                    readMethod.Invoke(probe, new object[] { "stale_tick", 2500, IntPtr.Zero });
            });
            var uiReader = System.Threading.Tasks.Task.Run(() =>
            {
                for (int i = 0; i < 200; i++)
                    probe.TryDispatchQueueProbeForTests(2500);
            });

            System.Threading.Tasks.Task.WaitAll(bgReader, uiReader);
            cts.Cancel();
            writerTask.Wait(2000);

            Assert.NotEmpty(deltas);
            foreach (long delta in deltas)
                Assert.True(delta >= 0, "Expected non-negative counter delta under concurrent reads, got " + delta);
        }

        [Fact]
        public void UiFreezeProbe_DoesNotImportPeekMessageWInDefaultPassiveTier()
        {
            var methods = typeof(UiFreezeProbe).GetMethods(
                BindingFlags.NonPublic | BindingFlags.Public | BindingFlags.Static);
            foreach (MethodInfo m in methods)
            {
                var dllImport = m.GetCustomAttribute<DllImportAttribute>();
                if (dllImport == null) continue;
                string entry = dllImport.EntryPoint ?? m.Name;
                Assert.DoesNotContain("PeekMessage", entry, StringComparison.OrdinalIgnoreCase);
            }
        }
    }
}
