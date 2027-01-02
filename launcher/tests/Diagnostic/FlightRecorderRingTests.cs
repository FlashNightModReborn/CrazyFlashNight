using System;
using System.Collections.Generic;
using CF7Launcher.Diagnostic;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Diagnostic
{
    public sealed class FlightRecorderRingTests
    {
        private const long FakeFreq = 10_000_000L; // 10 MHz -> 10_000 ticks/ms

        private static long MsToTicks(double ms) => (long)(ms * (FakeFreq / 1000.0));

        [Theory]
        [InlineData(null, true)]
        [InlineData("", true)]
        [InlineData("   ", true)]
        [InlineData("1", true)]
        [InlineData("true", true)]
        [InlineData("on", true)]
        [InlineData("yes", true)]
        [InlineData("0", false)]
        [InlineData("false", false)]
        [InlineData("FALSE", false)]
        [InlineData("off", false)]
        [InlineData("Off", false)]
        [InlineData("no", false)]
        [InlineData(" 0 ", false)]
        public void KillSwitch_ParseEnabledEnvValue_HonorsExplicitDisableOnly(string raw, bool expected)
        {
            Assert.Equal(expected, FlightRecorderRing.ParseEnabledEnvValue(raw));
        }

        [Fact]
        public void DisabledRing_NeverDumpsOrEmits()
        {
            var emitted = new List<JObject>();
            var ring = new FlightRecorderRing(
                enabledOverride: false,
                qpcNow: () => MsToTicks(1000),
                qpcFreq: FakeFreq,
                emitSink: (_, _, _, _, build, _) => emitted.Add(build()));

            Assert.False(ring.Enabled);
            ring.RecordUiTick(500.0, scene: 1, eligible: true);
            ring.RecordWatchdogTick(1200.0, eligible: true);
            ring.RecordCompositorSample(500.0, 10.0, 10.0, 500.0, 1, "wgc", true, true);
            ring.RecordAs2Sample(1, 10.0, 300, 2, admitted: true);
            ring.NotifyFreezeProbe("stale_enter", 3000);
            Assert.False(ring.TryTriggerDump("ui_stall", 500.0, 250.0));

            Assert.Equal(0, ring.DumpCount);
            Assert.Empty(emitted);
        }

        [Fact]
        public void PreAllocated512SlotRing_TracksOverwrittenEntriesAndActualSpan()
        {
            double nowMs = 0.0;
            var dumps = new List<(string EventName, int Tier, bool HighPriority, JObject Payload)>();
            var ring = new FlightRecorderRing(
                enabledOverride: true,
                qpcNow: () => MsToTicks(nowMs),
                qpcFreq: FakeFreq,
                emitSink: (name, tier, _, _, build, hp) => dumps.Add((name, tier, hp, build())));

            for (int i = 0; i < 600; i++)
            {
                nowMs = i * 10.0;
                ring.RecordUiTick(16.7, scene: 3, flags: 0, eligible: true);
            }

            Assert.Empty(dumps);
            Assert.True(ring.TryTriggerDump("ui_stall", 320.0, FlightRecorderRing.UiStallThresholdMs));
            Assert.Single(dumps);

            var dump = dumps[0];
            Assert.Equal("flight_recorder_dump", dump.EventName);
            Assert.Equal(2, dump.Tier);
            Assert.True(dump.HighPriority);

            JObject p = dump.Payload;
            Assert.Equal("ui_stall", (string)p["trigger"]);
            Assert.Equal(320.0, (double)p["triggerValueMs"]);
            Assert.Equal(250.0, (double)p["thresholdMs"]);
            Assert.Equal(1, (int)p["dumpSeq"]);
            Assert.Equal(0, (int)p["suppressedCount"]);
            Assert.Equal(15.0, (double)p["requestedWindowSec"]);
            Assert.Equal(512, (int)p["entryCount"]);
            Assert.Equal(88L, (long)p["overwrittenEntries"]);
            Assert.InRange((double)p["actualSpanSec"], 5.10, 5.12);

            var entries = (JArray)p["entries"];
            Assert.Equal(512, entries.Count);
            Assert.Equal(7, ((JArray)entries[0]).Count);
        }

        [Fact]
        public void VisualOnlyRoute_Suppresses250msIdleAndTriggersAt400ms()
        {
            double nowMs = 1000.0;
            var dumps = new List<JObject>();
            var ring = new FlightRecorderRing(
                enabledOverride: true,
                qpcNow: () => MsToTicks(nowMs),
                qpcFreq: FakeFreq,
                emitSink: (_, _, _, _, build, _) => dumps.Add(build()));

            // DirectVisual intentionally idles unchanged frames up to 250ms -> must NOT trigger.
            ring.RecordCompositorSample(250.0, 5.0, 5.0, 250.0, 2, "visual_only",
                presentedSerialChanged: true, eligibleForTrigger: true);
            nowMs += 1000.0;
            ring.RecordCompositorSample(399.0, 5.0, 5.0, 399.0, 2, "visual_only",
                presentedSerialChanged: true, eligibleForTrigger: true);
            Assert.Empty(dumps);

            // Reaching >= 400ms on visual_only triggers compositor_gap with 400ms threshold.
            nowMs += 1000.0;
            ring.RecordCompositorSample(20.0, 5.0, 5.0, 400.0, 2, "visual_only",
                presentedSerialChanged: false, eligibleForTrigger: true);
            Assert.Single(dumps);
            Assert.Equal("compositor_gap", (string)dumps[0]["trigger"]);
            Assert.Equal(400.0, (double)dumps[0]["thresholdMs"]);
        }

        [Fact]
        public void GpuWorldRoute_RecordsSeparateFlagAndRaw250msIdleWithoutDump()
        {
            double nowMs = 1000.0;
            var dumps = new List<JObject>();
            var ring = new FlightRecorderRing(
                enabledOverride: true, qpcNow: () => MsToTicks(nowMs), qpcFreq: FakeFreq,
                emitSink: (_, _, _, _, build, _) => dumps.Add(build()));
            ring.RecordCompositorSample(250, 2, 3, 250, 3, "gpu_world", true, true);
            Assert.Empty(dumps);
            nowMs += 1000;
            ring.RecordCompositorSample(20, 2, 3, 400, 3, "gpu_world", false, true);
            JObject dump = Assert.Single(dumps);
            Assert.Equal("compositor_gap", (string)dump["trigger"]);
            Assert.Equal(400.0, (double)dump["thresholdMs"]);
            JArray rows = (JArray)dump["entries"];
            Assert.Equal(2, rows.Count);
            Assert.Equal(3, (int)rows[0][1]);
            Assert.Equal(250.0, (double)rows[0][4]);
            Assert.Equal(8 | 4 | 2, (int)rows[0][6]);
            Assert.Equal(8 | 4, (int)rows[1][6]);
        }

        [Fact]
        public void WgcRoute_FreshnessGateRejectsStaleIntervalMaxAndUnchangedGapWhileRecordingAllSamples()
        {
            double nowMs = 1000.0;
            var dumps = new List<JObject>();
            var ring = new FlightRecorderRing(
                enabledOverride: true,
                qpcNow: () => MsToTicks(nowMs),
                qpcFreq: FakeFreq,
                emitSink: (_, _, _, _, build, _) => dumps.Add(build()));

            // Stale circular-buffer intervalMaxMs with presentedSerialChanged=false must NOT trigger.
            ring.RecordCompositorSample(180.0, 5.0, 5.0, 16.0, 4, "wgc",
                presentedSerialChanged: false, eligibleForTrigger: true);
            Assert.Empty(dumps);

            // Ineligible sample (e.g., minimized/viewportHeld) must record into ring without triggering.
            nowMs += 1000.0;
            ring.RecordCompositorSample(500.0, 5.0, 5.0, 500.0, 4, "wgc",
                presentedSerialChanged: true, eligibleForTrigger: false);
            Assert.Empty(dumps);

            // A018: First eligible sample after pause with presentedSerialChanged=false establishes baseline
            // without false-triggering on a stale pre-resume gap.
            nowMs += 1000.0;
            ring.RecordCompositorSample(16.0, 5.0, 5.0, 175.0, 4, "wgc",
                presentedSerialChanged: false, eligibleForTrigger: true);
            Assert.Empty(dumps);

            // Next sample where the live ongoing gap genuinely increases triggers compositor_gap once.
            nowMs += 1000.0;
            ring.RecordCompositorSample(16.0, 5.0, 5.0, 220.0, 4, "wgc",
                presentedSerialChanged: false, eligibleForTrigger: true);
            Assert.Single(dumps);
            Assert.Equal("compositor_gap", (string)dumps[0]["trigger"]);
            Assert.Equal(150.0, (double)dumps[0]["thresholdMs"]);
            // All 4 samples were recorded (including the ineligible one!).
            Assert.Equal(4, (int)dumps[0]["entryCount"]);

            // After cooldown, an unchanged 220ms gap with presentedSerialChanged=false must NOT re-trigger.
            nowMs += 15_000.0;
            ring.RecordCompositorSample(16.0, 5.0, 5.0, 220.0, 4, "wgc",
                presentedSerialChanged: false, eligibleForTrigger: true);
            Assert.Single(dumps);

            // A018: While gap episode is deduplicated (after cooldown), an independent fresh spike STILL triggers.
            nowMs += 1000.0;
            ring.RecordCompositorSample(120.0, 5.0, 5.0, 230.0, 4, "wgc",
                presentedSerialChanged: true, eligibleForTrigger: true);
            Assert.Equal(2, dumps.Count);
            Assert.Equal("compositor_spike", (string)dumps[1]["trigger"]);
            Assert.Equal(100.0, (double)dumps[1]["thresholdMs"]);
        }

        [Fact]
        public void EpisodeDedup_EscalationCooldownAnd20DumpSessionCap()
        {
            double nowMs = 1000.0;
            var dumps = new List<JObject>();
            var ring = new FlightRecorderRing(
                enabledOverride: true,
                qpcNow: () => MsToTicks(nowMs),
                qpcFreq: FakeFreq,
                emitSink: (_, _, _, _, build, _) => dumps.Add(build()));

            // Episode 1: initial stall at 300ms dumps.
            ring.RecordUiTick(300.0, scene: 1, eligible: true);
            Assert.Equal(1, ring.DumpCount);

            // After 10s cooldown, still in same episode at 500ms (< 2x 300) -> deduplicated!
            nowMs += 12_000.0;
            ring.RecordUiTick(500.0, scene: 1, eligible: true);
            Assert.Equal(1, ring.DumpCount);
            Assert.Equal(1, ring.SuppressedDumpCount);

            // Escalation >= 2x prior dumped value (600ms >= 2*300ms) -> dumps!
            nowMs += 1000.0;
            ring.RecordUiTick(600.0, scene: 1, eligible: true);
            Assert.Equal(2, ring.DumpCount);

            // Healthy tick clears episode; new stall within 10s cooldown is suppressed.
            nowMs += 1000.0;
            ring.RecordUiTick(33.0, scene: 1, eligible: true);
            nowMs += 2000.0;
            ring.RecordUiTick(300.0, scene: 1, eligible: true);
            Assert.Equal(2, ring.DumpCount);

            // Fill remaining session dumps up to MaxDumpsPerSession (20), then verify 21st+ suppressed.
            for (int i = 0; i < 25; i++)
            {
                nowMs += 11_000.0;
                ring.RecordUiTick(33.0, scene: 1, eligible: true);
                nowMs += 100.0;
                ring.RecordUiTick(310.0, scene: 1, eligible: true);
            }

            Assert.Equal(FlightRecorderRing.MaxDumpsPerSession, ring.DumpCount);
            Assert.Equal(FlightRecorderRing.MaxDumpsPerSession, dumps.Count);
            Assert.True(ring.SuppressedDumpCount >= 7);
        }

        [Fact]
        public void WatchdogAs2FreezeProbeAndWindowTrimming()
        {
            double nowMs = 0.0;
            var dumps = new List<JObject>();
            var ring = new FlightRecorderRing(
                enabledOverride: true,
                qpcNow: () => MsToTicks(nowMs),
                qpcFreq: FakeFreq,
                emitSink: (_, _, _, _, build, _) => dumps.Add(build()));

            // Populate old entries at t=0..4s that will be outside the 15s window later.
            for (int i = 0; i < 5; i++)
            {
                nowMs = i * 1000.0;
                ring.RecordPanelState("inventory", opened: i % 2 == 0);
            }

            // Watchdog threshold is strictly > 850ms.
            nowMs = 25_000.0;
            ring.RecordWatchdogTick(850.0, eligible: true);
            ring.RecordWatchdogTick(950.0, eligible: false);
            Assert.Empty(dumps);

            nowMs = 26_000.0;
            ring.RecordWatchdogTick(851.0, eligible: true);
            Assert.Single(dumps);
            Assert.Equal("ui_stall", (string)dumps[0]["trigger"]);
            Assert.Equal(850.0, (double)dumps[0]["thresholdMs"]);
            // Only the 3 entries at t=25s..26s remain within the 15s window (t=0..4s trimmed).
            Assert.Equal(3, (int)dumps[0]["entryCount"]);
            Assert.InRange((double)dumps[0]["actualSpanSec"], 0.99, 1.01);

            // AS2 spike gated by admitted and >= 150ms.
            nowMs += 11_000.0;
            ring.RecordAs2Sample(scene: 2, fps: 22.0, maxFrameMs: 149, longFrames: 1, admitted: true);
            ring.RecordAs2Sample(scene: 2, fps: 22.0, maxFrameMs: 200, longFrames: 1, admitted: false);
            Assert.Single(dumps);

            ring.RecordAs2Sample(scene: 2, fps: 22.0, maxFrameMs: 150, longFrames: 1, admitted: true);
            Assert.Equal(2, dumps.Count);
            Assert.Equal("as2_spike", (string)dumps[1]["trigger"]);

            // Freeze probe anomaly triggers, stale_exit clears episode without triggering.
            nowMs += 11_000.0;
            ring.NotifyFreezeProbe("stale_enter", 2300);
            Assert.Equal(3, dumps.Count);
            Assert.Equal("freeze_probe", (string)dumps[2]["trigger"]);

            nowMs += 11_000.0;
            ring.NotifyFreezeProbe("stale_exit", 100);
            Assert.Equal(3, dumps.Count);
        }

        [Fact]
        public void HungOnlyEpisode_RetiresOnHungExitWithoutStaleExit()
        {
            double nowMs = 1000.0;
            var dumps = new List<JObject>();
            var ring = new FlightRecorderRing(
                enabledOverride: true,
                qpcNow: () => MsToTicks(nowMs),
                qpcFreq: FakeFreq,
                emitSink: (_, _, _, _, build, _) => dumps.Add(build()));

            // Hung Flash window while Guardian heartbeat stays healthy -> hung_window dumps once.
            ring.NotifyFreezeProbe("hung_window", 50);
            Assert.Single(dumps);
            Assert.Equal("freeze_probe", (string)dumps[0]["trigger"]);

            // Repeated hung_window in same episode after cooldown is deduplicated.
            nowMs += 12_000.0;
            ring.NotifyFreezeProbe("hung_window", 50);
            Assert.Single(dumps);

            // A019: hung_exit retires the hung-only episode without dumping.
            nowMs += 1000.0;
            ring.NotifyFreezeProbe("hung_exit", 50);
            Assert.Single(dumps);

            // Subsequent hung_window starts a new episode and dumps again.
            nowMs += 1000.0;
            ring.NotifyFreezeProbe("hung_window", 50);
            Assert.Equal(2, dumps.Count);
        }

        [Fact]
        public void WindowTrimming_FiltersRelativeToDumpTriggerTimestamp()
        {
            double nowMs = 0.0;
            var dumps = new List<JObject>();
            var ring = new FlightRecorderRing(
                enabledOverride: true,
                qpcNow: () => MsToTicks(nowMs),
                qpcFreq: FakeFreq,
                emitSink: (_, _, _, _, build, _) => dumps.Add(build()));

            // Record entries at t=0..2s, then wait 30s with no new recordings.
            for (int i = 0; i < 3; i++)
            {
                nowMs = i * 1000.0;
                ring.RecordUiTick(16.0, scene: 1, eligible: true);
            }

            // A020: Direct dump triggered at t=30s must exclude entries older than 15s relative to trigger time.
            nowMs = 30_000.0;
            Assert.True(ring.TryTriggerDump("ui_stall", 300.0, 250.0));
            Assert.Single(dumps);
            Assert.Equal(0, (int)dumps[0]["entryCount"]);
            Assert.Equal(0.0, (double)dumps[0]["actualSpanSec"]);
        }
    }
}
