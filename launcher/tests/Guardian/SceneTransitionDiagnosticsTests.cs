using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Windows.Forms;
using CF7Launcher.Diagnostic;
using CF7Launcher.Guardian;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Guardian
{
    public sealed class SceneTransitionDiagnosticsTests
    {
        private sealed class Rig : IDisposable
        {
            internal readonly Form Owner = new();
            internal readonly SceneTransitionController Controller;
            internal bool Presented = true;
            internal bool Current = true;

            internal Rig()
            {
                string root = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", ".."));
                Controller = new SceneTransitionController(
                    Owner,
                    Owner,
                    root,
                    a => a(),
                    _ => true,
                    () => false,
                    _ => Presented,
                    _ => true,
                    Array.Empty<OverlayBase>(),
                    _ => { });
                Set(Controller, "_preparing", true); // Logic fixture never starts WebView2.
                Set(Controller, "_retainedScene", 2L);
                Set(Controller.SettlementSurface, "_panelInstance", "");
                Controller.ConfigureSettlement(_ => true, s => Current && s == 2);
                Controller.ConfigurePresentationFence(_ => Presented = false);
            }

            public void Dispose()
            {
                Controller.Dispose();
                Owner.Dispose();
            }
        }

        private static T Get<T>(object target, string name) =>
            (T)target.GetType().GetField(name, BindingFlags.Instance | BindingFlags.NonPublic).GetValue(target);

        private static void Set(object target, string name, object value) =>
            target.GetType().GetField(name, BindingFlags.Instance | BindingFlags.NonPublic).SetValue(target, value);

        private static void Call(object target, string name, params object[] args) =>
            target.GetType().GetMethod(name, BindingFlags.Instance | BindingFlags.NonPublic).Invoke(target, args);

        private static JObject Projection(string phase, int revision = 1, long scene = 2) => new()
        {
            ["requestId"] = "tr:1",
            ["targetScene"] = scene,
            ["phase"] = phase,
            ["revision"] = revision,
            ["imageId"] = "Andy"
        };

        [Fact]
        public void RegistrationAndDisposal_ExposesPassiveSnapshotAndUnregistersCleanly()
        {
            Assert.False(UiFreezeProbe.TryReadSceneTransitionDiagnosticsSafe(out _));

            using (var rig = new Rig())
            {
                Assert.True(UiFreezeProbe.TryReadSceneTransitionDiagnosticsSafe(out SceneTransitionProbeState idle));
                Assert.False(idle.TransitionActive);
                Assert.Null(idle.TransitionPhase);
                Assert.Null(idle.LastTransitionTimerTickAgeMs);
            }

            Assert.False(UiFreezeProbe.TryReadSceneTransitionDiagnosticsSafe(out SceneTransitionProbeState afterDispose));
            Assert.False(afterDispose.TransitionActive);
            Assert.Null(afterDispose.TransitionPhase);
            Assert.Null(afterDispose.LastTransitionTimerTickAgeMs);
        }

        [Fact]
        public void TimerTickTracksLastTransitionTimerTickAgeMs_DirectTickCallsDoNotSpoofIt()
        {
            long fakeQpc = Stopwatch.Frequency * 15;
            using var rig = new Rig();
            rig.Controller._probeQpcForTests = () => fakeQpc;

            // Present() invokes Tick() directly (not via _timer.Tick): updates phase/active
            // without spoofing _lastTransitionTimerTickQpc.
            Call(rig.Controller, "Present", Projection("cover", revision: 1));
            SceneTransitionProbeState coverState = UiFreezeProbe.ReadSceneTransitionDiagnosticsSafe();
            Assert.True(coverState.TransitionActive);
            Assert.Equal("cover", coverState.TransitionPhase);
            Assert.Null(coverState.LastTransitionTimerTickAgeMs);
            Assert.Equal(0L, Get<long>(rig.Controller, "_lastTransitionTimerTickQpc"));

            // Genuine _timer.Tick updates _lastTransitionTimerTickQpc.
            Call(rig.Controller, "OnTransitionTimerTick", rig.Controller, EventArgs.Empty);
            Assert.Equal(fakeQpc, Get<long>(rig.Controller, "_lastTransitionTimerTickQpc"));

            fakeQpc += (long)(Stopwatch.Frequency * 0.075);
            SceneTransitionProbeState afterTimerTick = UiFreezeProbe.ReadSceneTransitionDiagnosticsSafe();
            Assert.True(afterTimerTick.TransitionActive);
            Assert.Equal("cover", afterTimerTick.TransitionPhase);
            Assert.NotNull(afterTimerTick.LastTransitionTimerTickAgeMs);
            Assert.InRange(afterTimerTick.LastTransitionTimerTickAgeMs.Value, 74.0, 76.0);

            // Phase transitions update lock-free snapshot cleanly.
            Call(rig.Controller, "Present", Projection("loading", revision: 2));
            Assert.Equal("loading", UiFreezeProbe.ReadSceneTransitionDiagnosticsSafe().TransitionPhase);

            Call(rig.Controller, "Present", Projection("reveal", revision: 3));
            Assert.Equal("reveal", UiFreezeProbe.ReadSceneTransitionDiagnosticsSafe().TransitionPhase);

            // Hide clears active/phase while retaining timer liveness age.
            Call(rig.Controller, "Hide");
            SceneTransitionProbeState hidden = UiFreezeProbe.ReadSceneTransitionDiagnosticsSafe();
            Assert.False(hidden.TransitionActive);
            Assert.Null(hidden.TransitionPhase);
            Assert.NotNull(hidden.LastTransitionTimerTickAgeMs);
        }

        [Fact]
        public void SettlementResumeWait_ReportsSettlementResumePhaseUntilReleased()
        {
            using var rig = new Rig();
            Set(rig.Controller.SettlementSurface, "_panelInstance", "loot.resume");

            rig.Controller.ReleaseSettlement(
                "{\"type\":\"panel_cmd\",\"panel\":\"loot\",\"cmd\":\"close\",\"panelInstanceId\":\"loot.resume\"}");

            SceneTransitionProbeState waiting = UiFreezeProbe.ReadSceneTransitionDiagnosticsSafe();
            Assert.True(waiting.TransitionActive);
            Assert.Equal("settlement_resume", waiting.TransitionPhase);

            rig.Presented = true;
            Call(rig.Controller, "Tick");

            SceneTransitionProbeState released = UiFreezeProbe.ReadSceneTransitionDiagnosticsSafe();
            Assert.False(released.TransitionActive);
            Assert.Null(released.TransitionPhase);
        }

        [Fact]
        public void FreezeProbeEmission_EmitsTransitionDiagnosticsWithoutMutatingTimerOrRetrySemantics()
        {
            long fakeQpc = Stopwatch.Frequency * 40;
            using var rig = new Rig();
            rig.Controller._probeQpcForTests = () => fakeQpc;

            var timer = Get<Timer>(rig.Controller, "_timer");
            Assert.Equal(25, timer.Interval);

            Call(rig.Controller, "Present", Projection("loading", revision: 1));

            // Establish a pending COM-failure retry deadline (750ms retry semantics must stay untouched).
            DateTime retryBefore = DateTime.UtcNow.AddMilliseconds(750);
            Set(rig.Controller, "_recovering", true);
            Set(rig.Controller, "_retryAt", retryBefore);

            Call(rig.Controller, "OnTransitionTimerTick", rig.Controller, EventArgs.Empty);
            long tickQpcBeforeProbe = Get<long>(rig.Controller, "_lastTransitionTimerTickQpc");

            fakeQpc += (long)(Stopwatch.Frequency * 0.4);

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
            bgEmitMethod.Invoke(probe, new object[] { "stale_tick", 2500, IntPtr.Zero });

            Assert.True(probe.TryDispatchQueueProbeForTests(2500));
            Assert.Single(callbacks);
            callbacks[0]();

            Assert.Equal(2, emitted.Count);
            foreach (JObject payload in emitted)
            {
                Assert.True((bool)payload["transitionActive"]);
                Assert.Equal("loading", (string)payload["transitionPhase"]);
                Assert.InRange((double)payload["lastTransitionTimerTickAgeMs"], 399.0, 401.0);
            }

            // Passive observation must never inject timer ticks or alter retry semantics.
            Assert.Equal(tickQpcBeforeProbe, Get<long>(rig.Controller, "_lastTransitionTimerTickQpc"));
            Assert.Equal(25, timer.Interval);
            Assert.True(Get<bool>(rig.Controller, "_recovering"));
            Assert.Equal(retryBefore, Get<DateTime>(rig.Controller, "_retryAt"));
        }
    }
}
