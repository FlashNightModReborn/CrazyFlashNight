using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using CF7Launcher.Diagnostic;
using CF7Launcher.Guardian;
using CF7Launcher.Tasks;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Guardian;

public sealed class PerfSessionRollingTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "cf7-roll-" + Guid.NewGuid().ToString("N"));
    private readonly long _original = LogManager.MaxPerfSessionFileBytesForTests;

    public PerfSessionRollingTests() => Directory.CreateDirectory(_root);

    public void Dispose()
    {
        LogManager.MaxPerfSessionFileBytesForTests = _original;
        LogManager.Shutdown();
        Directory.Delete(_root, true);
    }

    private static JObject[] Parse(byte[] bytes) => Encoding.UTF8.GetString(bytes)
        .Split('\n', StringSplitOptions.RemoveEmptyEntries).Select(JObject.Parse).ToArray();

    [Fact]
    public void MultiRoll_SeventyFiveMinutesOfVirtualSamples_PreservesFaultAndExitAfterExport()
    {
        double elapsed = 0;
        DateTime start = new DateTime(2026, 12, 31, 1, 0, 0, DateTimeKind.Utc);
        LogManager.InitFileLog(_root, () => start.AddMilliseconds(elapsed), () => elapsed);
        string path = LogManager.PerfSessionLogPath;
        for (int i = 0; i < 16; i++)
            LogManager.EnqueuePerfEvent("mark", 1, () => new JObject { ["detail"] = "中文启动事件" });
        // Reproduce a late header past the 64 KiB prefix, even if the writer keeps up.
        for (int i = 0; i < 20; i++)
            LogManager.WritePerfSessionSample(new PerfTelemetrySnapshot { SampleRejectReason = new string('L', 4096) });
        LogManager.EnqueuePerfEvent("session_header", 1, () => new JObject { ["backendMode"] = "fixture" });

        // Finish the actual startup prefix before saturating the disk in the accelerated loop.
        Assert.True(SpinWait.SpinUntil(() =>
        {
            using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            using var reader = new StreamReader(stream);
            return reader.ReadToEnd().Contains("\"backendMode\":\"fixture\"");
        }, 3000));

        // The fake clock controls elapsedMs and utc. QPC remains real. Each synthetic second
        // drives the normal JSON serializer and actual file at >5 KiB/s; no 75 min sleep.
        var sample = new PerfTelemetrySnapshot { SampleRejectReason = new string('中', 1700) };
        for (int seconds = 1; seconds <= 75 * 60; seconds++)
        {
            elapsed = seconds * 1000d;
            sample.HostFrameOrdinal = seconds;
            LogManager.WritePerfSessionSample(sample);
        }
        foreach (string name in new[] { "freeze_probe", "flight_recorder_dump", "teardown_span" })
            LogManager.EnqueuePerfEvent(name, 2, () => new JObject { ["id"] = 617 }, highPriority: true);
        LogManager.Shutdown();

        byte[] raw = File.ReadAllBytes(path);
        Assert.InRange(raw.Length, 1, (int)LogManager.DefaultMaxPerfSessionFileBytes);
        var rows = Parse(raw);
        var end = rows.Last();
        Assert.Equal("session_end", (string)end["event"]);
        Assert.True(end.Value<int>("rollCount") >= 2);
        Assert.True(end.Value<bool>("truncated"));
        Assert.Equal(0, end.Value<int>("droppedAfterCap"));
        Assert.Empty(Directory.GetFiles(Path.GetDirectoryName(path), "*.tmp"));
        long omitted = rows.Single(r => (string)r["event"] == "packager_tail_gap").Value<long>("truncatedBytes");
        Assert.True(omitted > 15 * 1024 * 1024);
        byte[] exported = DiagnosticPackager.ReadSessionJsonlWithPreservedHead(
            path, DiagnosticPackager.MaxPerfSessionTailBytes, out bool trimmed, out string error);
        Assert.Null(error);
        Assert.True(trimmed);
        Assert.InRange(exported.Length, 1, (int)DiagnosticPackager.MaxPerfSessionTailBytes);
        var packed = Parse(exported);
        Assert.Equal("session_start", (string)packed[0]["event"]);
        Assert.Equal("fixture", (string)packed.Single(r => (string)r["event"] == "session_header")["backendMode"]);
        Assert.True(packed.Single(r => (string)r["event"] == "packager_tail_gap")
            .Value<long>("truncatedBytes") > omitted);
        Assert.Equal(4500, packed.Last(r => (string)r["event"] == "perf_sample").Value<int>("hostFrameOrdinal"));
        Assert.Equal(new[] { "freeze_probe", "flight_recorder_dump", "teardown_span", "session_end" },
            packed.TakeLast(4).Select(r => (string)r["event"]).ToArray());
        Assert.Equal(4500000d, packed.Last().Value<double>("elapsedMs"));
    }

    [Fact]
    public void DeniedReplace_AccountsForLossThenRetriesWithoutDisablingSession()
    {
        if (!OperatingSystem.IsWindows()) return;
        LogManager.MaxPerfSessionFileBytesForTests = 256 * 1024;
        LogManager.InitFileLog(_root);
        string path = LogManager.PerfSessionLogPath;
        var sample = new PerfTelemetrySnapshot { SampleRejectReason = new string('x', 3000) };
        using (var reader = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
        {
            for (int i = 0; i < 110; i++) LogManager.WritePerfSessionSample(sample);
        }
        Thread.Sleep(1100); // One-second backoff after sharing violation.
        for (int i = 0; i < 10; i++) LogManager.WritePerfSessionSample(sample);
        LogManager.EnqueuePerfEvent("freeze_probe", 2, () => new JObject(), highPriority: true);
        LogManager.Shutdown();
        var rows = Parse(File.ReadAllBytes(path));
        Assert.True(rows.Last().Value<long>("droppedAfterCap") > 0);
        Assert.True(rows.Last().Value<int>("rollCount") >= 1);
        Assert.Equal("freeze_probe", (string)rows[^2]["event"]);
        Assert.Empty(Directory.GetFiles(Path.GetDirectoryName(path), "*.tmp"));
    }

    [Fact]
    public async Task StopAndOneHzProducerDoNotWaitForBlockedDiskWriter()
    {
        LogManager.InitFileLog(_root);
        var frame = new FrameTask(null, null);
        using var blocked = new ManualResetEventSlim();
        using var resume = new ManualResetEventSlim();
        LogManager.PerfSessionWriteFailureForTests = () =>
        {
            blocked.Set();
            resume.Wait(TimeSpan.FromSeconds(5));
        };
        var producer = Task.Run(frame.SamplePerfTelemetryForTests);
        try
        {
            Assert.True(blocked.Wait(TimeSpan.FromSeconds(3)));
            var stop = Task.Run(frame.Stop);
            await Task.WhenAll(stop, producer).WaitAsync(TimeSpan.FromSeconds(1));
        }
        finally
        {
            resume.Set();
            LogManager.Shutdown();
        }
        Assert.Single(Parse(File.ReadAllBytes(LogManager.PerfSessionLogPath)),
            r => (string)r["event"] == "perf_sample");
    }
}
