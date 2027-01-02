using System;
using CF7Launcher.Guardian;
using CF7Launcher.Guardian.WorldCompositor;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Guardian;

public sealed class DisplayMonitorTests : IDisposable
{
    public DisplayMonitorTests() => DisplayMonitor.SetEnabled(true);

    public void Dispose()
    {
        DisplayMonitor.SetEnabled(false);
        DisplayMonitor.Reset(retired: true);
        DisplayMonitor.Bind(null);
    }

    private static void Report(double ms, ulong fresh, ulong repeats, ulong longGaps) =>
        DisplayMonitor.Observe(ms, " GPU-1 ", new NativeCompositorSession.WorldGapStats {
            FreshWorldFrames = fresh, RepeatPresents = repeats, Over100Count = longGaps
        });

    [Fact]
    public void SuccessfulNewSourceDeltaUsesElapsedTimeAndIgnoresRepeatPresents()
    {
        Report(100, 80, 2, 0);
        Assert.Null(DisplayMonitor.ReadAt(100).Value.FreshHz);
        Report(1350, 110, 75, 4);
        var reading = DisplayMonitor.ReadAt(1400).Value;
        Assert.Equal(24d, reading.FreshHz);
        Assert.Equal(4, reading.Gaps100);
        Assert.Null(reading.LogicHz);
        Assert.Equal(4, (int)DisplayMonitor.Snapshot()["newGaps100"]);
        Assert.Equal(70.9, (double)DisplayMonitor.Snapshot()["repeatPct"]);
        DisplayMonitor.SetEnabled(true); // reapplying the same prefs keeps the baseline
        Report(2350, 110, 111, 4);
        Assert.Equal(0d, DisplayMonitor.ReadAt(2350).Value.FreshHz);
    }

    [Fact]
    public void MissingStoppedStaleAndRebasedCountersAreNotZeroOrBridged()
    {
        Report(0, 50, 0, 0);
        Report(1000, 80, 0, 0);
        Assert.Equal(0, DisplayMonitor.ReadAt(1000).Value.Gaps100);
        Assert.Null(DisplayMonitor.ReadAt(4000).Value.Gaps100);
        Report(4000, 170, 0, 2);
        Assert.Null(DisplayMonitor.ReadAt(4000).Value.FreshHz);
        Report(5000, 1, 0, 0);
        Assert.Null(DisplayMonitor.ReadAt(5000).Value.FreshHz);
        DisplayMonitor.Observe(6000, "GPU-1", null);
        Assert.Null(DisplayMonitor.ReadAt(6000).Value.Gaps100);
        Assert.Equal(0, (int)DisplayMonitor.Snapshot()["gaps100"]);
        Report(7000, 50, 0, 0);
        Assert.Null(DisplayMonitor.ReadAt(7000).Value.FreshHz);
        DisplayMonitor.Reset(retired: false);
        Report(8000, 80, 0, 1);
        Assert.Null(DisplayMonitor.ReadAt(8000).Value.FreshHz);
    }

    [Fact]
    public void PanelKeepsReceiptButNeverBridgesSuspendedTime()
    {
        Report(500,100,10,14);
        Report(1500,121,20,15);
        DisplayMonitor.Reset(retired:false);
        var report = DisplayMonitor.Snapshot();
        Assert.Equal(21, (int)report["freshHz"]);
        Assert.Equal(1, (int)report["newGaps100"]);
        Assert.Equal(15, (int)report["gaps100"]);
        Report(2100,124,25,16);
        Assert.Equal(JTokenType.Null, DisplayMonitor.Snapshot()["newGaps100"].Type);
    }

    [Fact]
    public void DisabledMonitorRetainsOnlyDeviceReceiptUntilRetired()
    {
        DisplayMonitor.SetEnabled(false);
        Report(0, 70, 15, 3);
        Assert.Null(DisplayMonitor.Current);
        var receipt = DisplayMonitor.Snapshot();
        Assert.Equal("GPU-1", (string)receipt["adapter"]);
        foreach (var field in new[] { "freshHz", "logicHz", "gaps100" })
            Assert.Equal(JTokenType.Null, receipt[field].Type);
        DisplayMonitor.SetEnabled(true);
        Report(1000, 100, 15, 3);
        Assert.Null(DisplayMonitor.ReadAt(1000).Value.FreshHz);
        DisplayMonitor.Reset(retired: true);
        // Verify the in-process snapshot and the JSON delivered to settings.
        var retired = DisplayMonitor.Snapshot();
        Assert.Equal(JTokenType.Null, retired["adapter"].Type);
        Assert.Equal(JTokenType.Null, JObject.Parse(retired.ToString())["adapter"].Type);
    }

    [Fact]
    public void LogicRequiresAFreshAcceptedActiveSample()
    {
        double now = 10;
        var buffer = new FpsRingBuffer(4, () => now);
        DisplayMonitor.Bind(buffer);
        buffer.NotifyConnectionReady(1);
        buffer.Push(50); // unqualified history is not an accepted AS2 sample
        Assert.Null(DisplayMonitor.Current.Value.LogicHz);
        var sample = new RenderSample { Frames = 13, DurationMs = 500 };
        void Send(bool active = true, bool ready = true) =>
            buffer.PushAcceptedSample(sample, 1, 1, now, active, ready);
        Send();
        Assert.Equal(26d, (double)DisplayMonitor.Snapshot()["logicHz"]);
        now += FpsRingBuffer.FreshSampleLimitMs;
        Assert.Null(buffer.CurrentLogicHz);
        Send(active: false);
        Assert.Null(buffer.CurrentLogicHz);
        Send(ready: false);
        Assert.Null(buffer.CurrentLogicHz);
        sample.Held = true;
        Send();
        Assert.Null(buffer.CurrentLogicHz);
        sample.Held = false;
        sample.Paused = true;
        Send();
        Assert.Null(buffer.CurrentLogicHz);
        sample.Paused = false;
        Send();
        buffer.NotifyConnectionDisconnected(1);
        Assert.Null(buffer.CurrentLogicHz);
    }
}
