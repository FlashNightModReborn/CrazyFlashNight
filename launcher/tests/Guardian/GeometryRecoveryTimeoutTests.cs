using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Windows.Forms;
using CF7Launcher.Diagnostic;
using CF7Launcher.Guardian;
using CF7Launcher.Guardian.WorldCompositor;
using Xunit;

namespace CF7Launcher.Tests.Guardian
{
    public sealed class GeometryRecoveryTimeoutTests
    {
        private static void InvokeCheckGeometryRecoveryTimeout(WorldCompositorController controller, double now)
        {
            typeof(WorldCompositorController)
                .GetMethod("CheckGeometryRecoveryTimeout", BindingFlags.NonPublic | BindingFlags.Instance)
                .Invoke(controller, new object[] { now });
        }

        private static T GetPrivateField<T>(WorldCompositorController controller, string fieldName)
        {
            return (T)typeof(WorldCompositorController)
                .GetField(fieldName, BindingFlags.NonPublic | BindingFlags.Instance)
                .GetValue(controller);
        }

        private static void SetPrivateField(WorldCompositorController controller, string fieldName, object value)
        {
            typeof(WorldCompositorController)
                .GetField(fieldName, BindingFlags.NonPublic | BindingFlags.Instance)
                .SetValue(controller, value);
        }

        [Fact]
        public void ExpiredTimeout_ChecksDeadlineBeforeNativeReadCaptureStatusAndUsesManagedCache()
        {
            double now = 2000.0;
            using var owner = new Form();
            using var controller = WorldCompositorTests.RenderController(owner, () => now);

            int nativeProbeCalls = 0;
            var loggedLines = new List<string>();
            var sampleStatus = new NativeCompositorSession.CaptureStatus
            {
                Generation = 7,
                ExtentRevision = 3,
                Width = 1280,
                Height = 720,
                PresentSerial = 42,
                OutputWidth = 1280,
                OutputHeight = 720,
                PresentedFrameQpcMs = 950.0
            };

            controller._readCaptureStatusForTests = () =>
            {
                nativeProbeCalls++;
                return sampleStatus;
            };
            controller._geometryDiagnosticSinkForTests = line => loggedLines.Add(line);

            // Non-expired tick (>1000ms since _lastLogMs=0): probes native once and caches snapshot.
            InvokeCheckGeometryRecoveryTimeout(controller, now);
            Assert.Equal(1, nativeProbeCalls);
            Assert.Single(loggedLines);
            Assert.Contains("generation=7", loggedLines[0]);
            Assert.Contains("serial=42", loggedLines[0]);

            // Exact 10s expiry (also >1000ms since last log): MUST NOT call native ReadCaptureStatus!
            now = 12000.0;
            var tie = Assert.Throws<TargetInvocationException>(() => InvokeCheckGeometryRecoveryTimeout(controller, now));
            Assert.IsType<WorldCompositorController.GeometryRecoveryTimeout>(tie.InnerException);

            Assert.Equal(1, nativeProbeCalls);
            Assert.Equal(2, loggedLines.Count);
            Assert.Contains("cached=true", loggedLines[1]);
            Assert.Contains("finalTimeout=true", loggedLines[1]);
            Assert.Contains("generation=7", loggedLines[1]);
            Assert.Contains("extentRevision=3", loggedLines[1]);
            Assert.Contains("serial=42", loggedLines[1]);
        }

        [Fact]
        public void NonExpiredNativeProbeException_IsIsolatedWithoutAbortingRecovery()
        {
            double now = 2000.0;
            using var owner = new Form();
            using var controller = WorldCompositorTests.RenderController(owner, () => now);

            int nativeProbeCalls = 0;
            var loggedLines = new List<string>();
            controller._readCaptureStatusForTests = () =>
            {
                nativeProbeCalls++;
                throw new InvalidOperationException("simulated native mutex contention");
            };
            controller._geometryDiagnosticSinkForTests = line => loggedLines.Add(line);

            // Non-expired call must swallow/log probe exception and keep recovery alive.
            InvokeCheckGeometryRecoveryTimeout(controller, now);
            Assert.Equal(1, nativeProbeCalls);
            Assert.Single(loggedLines);
            Assert.Contains("captureStatusError=InvalidOperationException", loggedLines[0]);

            // At expiry, timeout throws cleanly without invoking the failing native probe again.
            now = 12000.0;
            var tie = Assert.Throws<TargetInvocationException>(() => InvokeCheckGeometryRecoveryTimeout(controller, now));
            Assert.IsType<WorldCompositorController.GeometryRecoveryTimeout>(tie.InnerException);
            Assert.Equal(1, nativeProbeCalls);
        }

        [Fact]
        public void UiTickAnchor_ResetsOnDemandRetirementStopCaptureAndDispose()
        {
            using var owner = new Form();
            using var controller = WorldCompositorTests.RenderController(owner, () => 100.0);

            SetPrivateField(controller, "_lastActiveUiTickQpc", 123456789L);
            controller.UpdatePresentationDemand(false, "owner_minimized");
            Assert.Equal(0L, GetPrivateField<long>(controller, "_lastActiveUiTickQpc"));

            SetPrivateField(controller, "_lastActiveUiTickQpc", 987654321L);
            typeof(WorldCompositorController)
                .GetMethod("StopCapture", BindingFlags.NonPublic | BindingFlags.Instance)
                .Invoke(controller, null);
            Assert.Equal(0L, GetPrivateField<long>(controller, "_lastActiveUiTickQpc"));
        }

        [Fact]
        public void WorldDiagnosticsRegistration_ReflectsRecoveryWaitAndUnregistersOnDispose()
        {
            using var owner = new Form();
            var controller = WorldCompositorTests.RenderController(owner, () => 500.0);
            try
            {
                controller.BeginCaptureWait(CaptureWaitReason.GeometryInvalid, hold: false);
                WorldProbeState state = UiFreezeProbe.ReadWorldDiagnosticsSafe();
                Assert.True(state.RecoveryWaiting);
                Assert.Equal("GeometryInvalid", state.RecoveryWaitReason);
            }
            finally
            {
                controller.Dispose();
            }

            WorldProbeState afterDispose = UiFreezeProbe.ReadWorldDiagnosticsSafe();
            Assert.Equal(IntPtr.Zero, afterDispose.SurfaceHwnd);
            Assert.False(afterDispose.RecoveryWaiting);
            Assert.Null(afterDispose.RecoveryWaitReason);
            Assert.Null(afterDispose.RecoveryCoverAgeMs);
            Assert.Null(afterDispose.LastCompositorTickAgeMs);
            Assert.False(afterDispose.RecoveryDemand);
            Assert.False(UiFreezeProbe.TryReadWorldDiagnosticsSafe(out _));
        }

        [Fact]
        public void RecoveryCoverAgeMs_TracksVisibleDurationPreservesAcrossResizeAndResetsOnHideOrStopCapture()
        {
            long fakeQpc = Stopwatch.Frequency * 10;
            using var owner = new Form();
            using var controller = WorldCompositorTests.RenderController(owner, () => 500.0);
            controller._probeQpcForTests = () => fakeQpc;

            var updateCoverMethod = typeof(WorldCompositorController)
                .GetMethod("UpdateRecoveryCoverState", BindingFlags.NonPublic | BindingFlags.Instance);
            var stopCaptureMethod = typeof(WorldCompositorController)
                .GetMethod("StopCapture", BindingFlags.NonPublic | BindingFlags.Instance);
            Assert.NotNull(updateCoverMethod);
            Assert.NotNull(stopCaptureMethod);

            WorldProbeState initial = UiFreezeProbe.ReadWorldDiagnosticsSafe();
            Assert.False(initial.RecoveryCover);
            Assert.Null(initial.RecoveryCoverAgeMs);
            Assert.True(initial.RecoveryDemand);

            // Transition false -> true records _recoveryCoverShownQpc.
            updateCoverMethod.Invoke(controller, new object[] { true });
            long shownQpc = GetPrivateField<long>(controller, "_recoveryCoverShownQpc");
            Assert.Equal(fakeQpc, shownQpc);

            fakeQpc += (long)(Stopwatch.Frequency * 0.35);
            WorldProbeState visible1 = UiFreezeProbe.ReadWorldDiagnosticsSafe();
            Assert.True(visible1.RecoveryCover);
            Assert.NotNull(visible1.RecoveryCoverAgeMs);
            Assert.InRange(visible1.RecoveryCoverAgeMs.Value, 349.0, 351.0);

            // Repeated true (e.g. cover resize while already visible) must NOT reset _recoveryCoverShownQpc.
            updateCoverMethod.Invoke(controller, new object[] { true });
            Assert.Equal(shownQpc, GetPrivateField<long>(controller, "_recoveryCoverShownQpc"));

            fakeQpc += (long)(Stopwatch.Frequency * 0.25);
            WorldProbeState visible2 = UiFreezeProbe.ReadWorldDiagnosticsSafe();
            Assert.True(visible2.RecoveryCover);
            Assert.InRange(visible2.RecoveryCoverAgeMs.Value, 599.0, 601.0);

            // Hide (true -> false) clears _recoveryCoverShownQpc and RecoveryCoverAgeMs.
            updateCoverMethod.Invoke(controller, new object[] { false });
            Assert.Equal(0L, GetPrivateField<long>(controller, "_recoveryCoverShownQpc"));
            WorldProbeState hidden = UiFreezeProbe.ReadWorldDiagnosticsSafe();
            Assert.False(hidden.RecoveryCover);
            Assert.Null(hidden.RecoveryCoverAgeMs);

            // Re-show and verify StopCapture() also clears _recoveryCoverShownQpc and RecoveryCoverAgeMs.
            updateCoverMethod.Invoke(controller, new object[] { true });
            fakeQpc += (long)(Stopwatch.Frequency * 0.15);
            WorldProbeState reshown = UiFreezeProbe.ReadWorldDiagnosticsSafe();
            Assert.True(reshown.RecoveryCover);
            Assert.InRange(reshown.RecoveryCoverAgeMs.Value, 149.0, 151.0);

            stopCaptureMethod.Invoke(controller, null);
            Assert.Equal(0L, GetPrivateField<long>(controller, "_recoveryCoverShownQpc"));
            WorldProbeState afterStop = UiFreezeProbe.ReadWorldDiagnosticsSafe();
            Assert.False(afterStop.RecoveryCover);
            Assert.Null(afterStop.RecoveryCoverAgeMs);
        }

        [Fact]
        public void RecoveryDemand_DistinguishesPanelTakeoverCoverFromRecoveryWaitCover()
        {
            long fakeQpc = Stopwatch.Frequency * 30;
            using var owner = new Form();
            using var controller = WorldCompositorTests.RenderController(owner, () => 1000.0);
            controller._probeQpcForTests = () => fakeQpc;

            var updateCoverMethod = typeof(WorldCompositorController)
                .GetMethod("UpdateRecoveryCoverState", BindingFlags.NonPublic | BindingFlags.Instance);
            Assert.NotNull(updateCoverMethod);

            // 1. Recovery wait cover: Demand=true, Waiting=true, Cover=true.
            controller.BeginCaptureWait(CaptureWaitReason.GeometryInvalid, hold: false);
            updateCoverMethod.Invoke(controller, new object[] { true });
            fakeQpc += (long)(Stopwatch.Frequency * 0.5);

            WorldProbeState waitState = UiFreezeProbe.ReadWorldDiagnosticsSafe();
            Assert.True(waitState.RecoveryCover);
            Assert.True(waitState.RecoveryDemand);
            Assert.True(waitState.RecoveryWaiting);
            Assert.Equal("GeometryInvalid", waitState.RecoveryWaitReason);
            Assert.InRange(waitState.RecoveryCoverAgeMs.Value, 499.0, 501.0);

            // 2. Legitimate panel-takeover cover: Demand retires to false while cover stays visible.
            controller.UpdatePresentationDemand(false, "panel_takeover");
            WorldProbeState takeoverState = UiFreezeProbe.ReadWorldDiagnosticsSafe();
            Assert.True(takeoverState.RecoveryCover);
            Assert.False(takeoverState.RecoveryDemand);
            Assert.False(takeoverState.RecoveryWaiting);
            Assert.NotNull(takeoverState.RecoveryCoverAgeMs);

            // 3. Panel closes and demand resumes while cover still awaits fresh presentation.
            controller.UpdatePresentationDemand(true, "panel_closed");
            WorldProbeState resumedState = UiFreezeProbe.ReadWorldDiagnosticsSafe();
            Assert.True(resumedState.RecoveryCover);
            Assert.True(resumedState.RecoveryDemand);
            Assert.True(resumedState.RecoveryWaiting);
        }

        [Fact]
        public void LastCompositorTickAgeMs_TracksOnTickEntryAndObservationNeverMutatesRecoveryState()
        {
            long fakeQpc = Stopwatch.Frequency * 50;
            using var owner = new Form();
            var controller = WorldCompositorTests.RenderController(owner, () => 2000.0);
            try
            {
                controller._probeQpcForTests = () => fakeQpc;
                controller.BeginCaptureWait(CaptureWaitReason.GeometryInvalid, hold: false);

                var recovery = GetPrivateField<CaptureRecoveryTransaction>(controller, "_recovery");
                long revBefore = recovery.Revision;
                long ticksBefore = UiActivityCounters.Snapshot().CompositorTicks;

                // Passive diagnostics read before any OnTick must return null age and zero mutations.
                WorldProbeState beforeTick = UiFreezeProbe.ReadWorldDiagnosticsSafe();
                Assert.Null(beforeTick.LastCompositorTickAgeMs);
                Assert.Equal(0L, GetPrivateField<long>(controller, "_lastOnTickQpc"));
                Assert.Equal(revBefore, recovery.Revision);
                Assert.Equal(ticksBefore, UiActivityCounters.Snapshot().CompositorTicks);
                Assert.True(recovery.Demand);
                Assert.True(recovery.Waiting);

                // Genuine OnTick entry updates _lastOnTickQpc; advancing QPC yields exact age.
                var onTickMethod = typeof(WorldCompositorController)
                    .GetMethod("OnTick", BindingFlags.NonPublic | BindingFlags.Instance);
                Assert.NotNull(onTickMethod);
                onTickMethod.Invoke(controller, new object[] { controller, EventArgs.Empty });
                Assert.Equal(fakeQpc, GetPrivateField<long>(controller, "_lastOnTickQpc"));

                fakeQpc += (long)(Stopwatch.Frequency * 0.12);
                WorldProbeState afterTick = UiFreezeProbe.ReadWorldDiagnosticsSafe();
                Assert.NotNull(afterTick.LastCompositorTickAgeMs);
                Assert.InRange(afterTick.LastCompositorTickAgeMs.Value, 119.0, 121.0);
            }
            finally
            {
                controller.Dispose();
            }

            Assert.Equal(0L, GetPrivateField<long>(controller, "_lastOnTickQpc"));
            Assert.False(UiFreezeProbe.TryReadWorldDiagnosticsSafe(out _));
        }

        [Fact]
        public void CombatFxCapabilities_DesiredVsAdvertisedPublishesOnceWithout500msResendLoop()
        {
            double now = 1000.0;
            using var owner = new Form();
            using var controller = WorldCompositorTests.RenderController(owner, () => now);

            var published = new List<(bool Sprites, bool Lights, int ShakeGen)>();
            controller.CombatFxCapabilityChanged = (sprites, lights, _, _, gen) =>
            {
                published.Add((sprites, lights, gen));
                return true;
            };

            controller.CombatFxConnectionReady(1);
            // Initial connection handshake publishes grant=0 once.
            int initialCount = published.Count;

            var updateMethod = typeof(WorldCompositorController)
                .GetMethod("UpdateCombatFxCapabilities", BindingFlags.NonPublic | BindingFlags.Instance);

            now = 2000.0;
            updateMethod.Invoke(controller, new object[] { true, true, now });
            Assert.Equal(initialCount + 1, published.Count);

            // Repeated ticks >500ms later with unchanged desired capabilities must NOT resend.
            now = 3000.0;
            updateMethod.Invoke(controller, new object[] { true, true, now });
            now = 5000.0;
            updateMethod.Invoke(controller, new object[] { true, true, now });
            Assert.Equal(initialCount + 1, published.Count);
        }

        [Fact]
        public void TeardownSpanHelpers_SwallowDiagnosticClockExceptionsAndPreserveOriginalExceptions()
        {
            string tempRoot = Path.Combine(
                Path.GetTempPath(),
                "cf7-teardown-span-a009-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(tempRoot);

            bool failClock = false;
            LogManager.InitFileLog(
                tempRoot,
                () => failClock ? throw new InvalidOperationException("diagnostic utc failure") : DateTime.UtcNow,
                () => failClock ? throw new InvalidOperationException("diagnostic now failure") : 100.0);

            try
            {
                failClock = true;

                var stopHelper = typeof(WorldCompositorController).GetMethod(
                    "EmitStopCaptureTeardownSpanSafe",
                    BindingFlags.NonPublic | BindingFlags.Static);
                Assert.NotNull(stopHelper);

                var helpHelper = typeof(CompositionHelpSurface).GetMethod(
                    "EmitTeardownSpanSafe",
                    BindingFlags.NonPublic | BindingFlags.Static);
                Assert.NotNull(helpHelper);

                var webHelper = typeof(WebOverlayForm).GetMethod(
                    "EmitWebOverlayTeardownSpanSafe",
                    BindingFlags.NonPublic | BindingFlags.Static);
                Assert.NotNull(webHelper);

                long start = Stopwatch.GetTimestamp();

                // Verify diagnostic failures inside finally helpers never mask an original teardown exception.
                Action failingTeardown = () =>
                {
                    try
                    {
                        throw new InvalidDataException("original teardown error");
                    }
                    finally
                    {
                        stopHelper.Invoke(null, new object[] { start, false, "InvalidDataException" });
                        helpHelper.Invoke(null, new object[] { "help_surface", start, 1.0, 2.0, false, "InvalidDataException" });
                        webHelper.Invoke(null, new object[] { "webview_dispose", start, Environment.CurrentManagedThreadId, 3.0, false, "InvalidDataException", null });
                    }
                };
                var original = Assert.Throws<InvalidDataException>(failingTeardown);

                Assert.Equal("original teardown error", original.Message);
            }
            finally
            {
                failClock = false;
                LogManager.Shutdown();
                try { Directory.Delete(tempRoot, recursive: true); } catch { }
            }
        }
    }
}
