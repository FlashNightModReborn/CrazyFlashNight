using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text;
using CF7Launcher.Diagnostic;
using CF7Launcher.Tasks;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Diagnostic;

public sealed class PerformanceReportTests : IDisposable
{
    private const string RunId = "00112233445566778899aabbccddeeff";
    private const string OtherRun = "ffffffffffffffffffffffffffffffff";
    private const string Stamp = "2026-12-31T00:00:00.0000000Z ";
    private const string Anchor = Stamp + "{\"type\":\"profile-anchor\",\"runId\":\"" + RunId + "\"}\n";
    private const string Start = "{\"event\":\"session_start\",\"schema\":\"cf7.perf-profile.v2\","
        + "\"v\":2,\"coreMvid\":\"test\",\"runId\":\"" + RunId + "\"}\n";
    private readonly string _root = Path.Combine(Path.GetTempPath(), "cf7-report-" + Guid.NewGuid().ToString("N"));
    private readonly string _profile, _core;

    public PerformanceReportTests()
    {
        _profile = Directory.CreateDirectory(Path.Combine(_root, "tmp", "swf2es-dev", "profile")).FullName;
        var logs = Directory.CreateDirectory(Path.Combine(_root, "logs", "perf-sessions"));
        _core = Path.Combine(logs.FullName, RunId + ".jsonl");
        File.WriteAllText(_core, Start);
    }

    public void Dispose() => Directory.Delete(_root, true);

    private static string Read(ZipArchive zip, string entry)
    {
        using var reader = new StreamReader(zip.GetEntry(entry).Open());
        return reader.ReadToEnd();
    }

    [Fact]
    public void LiveReportUsesOnlyCurrentWriterAndMatchingPlayerLogs()
    {
        File.WriteAllText(Path.Combine(_root, "config.toml"), "PRIVATE");
        File.WriteAllText(Path.Combine(_root, "logs", "launcher.log"), "PRIVATE");
        File.WriteAllText(Path.Combine(Path.GetDirectoryName(_core), "other.jsonl"), Start.Replace(RunId, OtherRun));
        File.WriteAllText(Path.Combine(_profile, "projector-2.log"), Anchor.Replace(RunId, OtherRun));
        File.WriteAllText(Path.Combine(_profile, "projector-3.log"), Anchor + Stamp
            + "{\"type\":\"dev-settings\",\"runId\":\"" + OtherRun + "\"}\n");
        File.WriteAllText(Path.Combine(_profile, "projector-4.log"), Stamp
            + "{\"type\":\"dev-settings\",\"runId\":\"" + RunId + "\"}\n");
        File.WriteAllText(Path.Combine(_profile, "projector-copy.log"), Anchor);
        string saves = Directory.CreateDirectory(Path.Combine(_profile, "SharedObjects")).FullName;
        File.WriteAllText(Path.Combine(saves, "projector-5.log"), Anchor);
        using var active = new FileStream(_core, FileMode.Append, FileAccess.Write, FileShare.Read);
        active.Write("{\"partial\":"u8);
        active.Flush();
        string player = "projector-1-" + OtherRun + ".log";
        using var projector = new FileStream(Path.Combine(_profile, player),
            FileMode.CreateNew, FileAccess.Write, FileShare.Read);
        projector.Write(Encoding.UTF8.GetBytes(Anchor + Stamp + "C:\\Users\\PrivateName\\trace\nunfinished"));
        projector.Flush();
        var result = PerformanceReport.Export(_root, _core, RunId,
            new JObject { ["actualSamples"] = 2, ["adapter"] = "GPU" }, true);
        Assert.False(result.ProjectorMissing);
        Assert.True(result.Truncated);
        using var zip = ZipFile.OpenRead(Path.Combine(_root, result.RelativePath));
        Assert.Equal(3, zip.Entries.Count);
        Assert.Equal(Start, Read(zip, "logs/perf-sessions/" + RunId + ".jsonl"));
        string projected = Read(zip, "logs/swf2es-dev/" + player);
        Assert.Contains(Anchor, projected);
        Assert.DoesNotContain("PrivateName", projected);
        Assert.DoesNotContain("unfinished", projected);
        var meta = JObject.Parse(Read(zip, "meta.json"));
        Assert.Equal(RunId, (string)meta["runId"]);
        Assert.Equal("test", (string)meta["build"]["coreMvid"]);
        Assert.Equal(2, (int)meta["graphicsAtPanelEntry"]["actualSamples"]);
        Assert.DoesNotContain("machine", meta.Properties().Select(p => p.Name));
    }

    [Fact]
    public void DifferentCoreRunOrUnexpectedLocationFailsWithoutOutput()
    {
        Assert.Throws<InvalidDataException>(() =>
            PerformanceReport.Export(_root, _core, OtherRun, new JObject(), false));
        string outside = Path.Combine(_profile, "fake.jsonl");
        File.WriteAllText(outside, Start);
        Assert.Throws<InvalidDataException>(() =>
            PerformanceReport.Export(_root, outside, RunId, new JObject(), false));
        File.AppendAllText(_core, "{\"event\":\"perf_sample\",\"runId\":\"" + OtherRun + "\"}\n");
        Assert.Throws<InvalidDataException>(() =>
            PerformanceReport.Export(_root, _core, RunId, new JObject(), false));
        Assert.Empty(Directory.GetFiles(_root, "*.zip*", SearchOption.AllDirectories));
    }

    [Fact]
    public void MissingProjectorIsDisclosedAndRepeatedExportsNeverOverwrite()
    {
        File.AppendAllText(_core, "{\"event\":\"packager_tail_gap\",\"truncatedBytes\":12}\n");
        var first = PerformanceReport.Export(_root, _core, RunId, new JObject(), true);
        var second = PerformanceReport.Export(_root, _core, RunId, new JObject(), false);
        Assert.True(first.ProjectorMissing);
        Assert.False(second.ProjectorMissing);
        Assert.True(second.Truncated);
        Assert.NotEqual(first.RelativePath, second.RelativePath);
        Assert.True(File.Exists(Path.Combine(_root, first.RelativePath)));
        Assert.True(File.Exists(Path.Combine(_root, second.RelativePath)));
    }

    [Fact]
    public void SettingsRejectsPathOverridesExpiredPanelsAndReplayWithoutCallingFlash()
    {
        var web = new List<JObject>();
        using var task = new SettingsTask(() => false, _ => throw new InvalidOperationException(),
            null, () => throw new InvalidOperationException());
        task.SetPostToWeb(s => web.Add(JObject.Parse(s)));
        task.BindPanelInstance("session");
        void Send(string id, string panel, JObject payload) =>
            task.HandleWebRequest("export_performance", new JObject
            {
                ["domain"] = "settings", ["callId"] = id, ["panelInstanceId"] = panel, ["payload"] = payload
            });
        var args = new JObject { ["v"] = 1 };
        Send("old", "expired", args);
        Send("path", "session", new JObject { ["v"] = 1, ["path"] = "unsafe" });
        Send("again", "session", args);
        Send("again", "session", args);
        Assert.Equal(new[] { "panel_instance_expired", "invalid_payload", "report_unavailable" },
            web.Select(r => (string)r["error"]));
    }
}
