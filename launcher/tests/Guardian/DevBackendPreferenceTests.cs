using System;
using System.IO;
using CF7Launcher.Bus;
using CF7Launcher.Config;
using CF7Launcher.Guardian;
using Xunit;

namespace CF7Launcher.Tests.Guardian;

public sealed class DevBackendPreferenceTests : IDisposable
{
    private const string Flash = "fp20";
    private const string Wgc = DevSwfBackend.Mode;
    private const string Gpu = DevSwfBackend.GpuMode;
    private readonly string _temp = Directory.CreateTempSubdirectory("cf7-git-player-").FullName;
    private string Root => Path.Combine(_temp, "Git 测试", "resources");
    private string Local => Path.Combine(_temp, "profile");
    private string Record => Path.Combine(Local, "CF7FlashNight", "GitRuntime",
        LegacyHttpAccessPolicy.ComputeProjectRootHash(Root) + ".v1");

    public void Dispose() => Directory.Delete(_temp, true);

    private DevBackendPreference Launch(string choice = null, bool installed = true)
        => new DevBackendPreference(Root, Local, choice, installed);

    [Fact]
    public void FirstLaunchDefaultsToFlashWithoutWritingAChoice()
    {
        var first = Launch();
        Assert.Equal(Flash, first.Selected);
        first.Observe("Ready");
        Assert.False(File.Exists(Record));
    }

    [Theory]
    [InlineData(Wgc, "wgc", "PrewarmHandshakeHeld")]
    [InlineData(Gpu, "gpu", "Ready")]
    [InlineData(Flash, "fp20", "PrewarmHandshakeHeld")]
    public void OnlyAnAnswerFromTheNewPlayerConfirmsTheVersionIndependentChoice(
        string target, string stored, string state)
    {
        Launch(Gpu).Observe("Ready");
        var switched = Launch(target);
        Assert.Equal(target, switched.Selected);
        switched.Observe("Spawning");
        switched.Observe("WaitingHandshake");
        switched.Observe("Error");
        Assert.Equal("pending", File.ReadAllText(Record));
        switched.Observe(state);
        Assert.Equal(stored, File.ReadAllText(Record));
        Assert.Equal(target, Launch().Selected);
    }

    [Fact]
    public void FailedRememberedPlayerCannotLoopAtStartup()
    {
        Launch(Gpu).Observe("Ready");
        Assert.Equal(Gpu, Launch().Selected);
        var recovery = Launch();
        Assert.Equal(Flash, recovery.Selected);
        Assert.NotEmpty(recovery.Notice);
        recovery.Observe("Ready");
        Assert.Equal(Flash, Launch().Selected);
        Assert.Equal("fp20", File.ReadAllText(Record));
    }

    [Fact]
    public void FreshCandidatePrefersWgcButNeverOverridesAnExplicitFlashChoice()
    {
        var first = new DevBackendPreference(Root, Local, null, true, defaultWgc: true);
        Assert.Equal(Wgc, first.Selected);
        first.Observe("PrewarmHandshakeHeld");
        Launch(Flash).Observe("Ready");
        Assert.Equal(Flash, new DevBackendPreference(Root, Local, null, true, defaultWgc: true).Selected);
        Assert.Equal(Flash, new DevBackendPreference(Root, Local + "-other", null, false, defaultWgc: true).Selected);
    }

    [Fact]
    public void OldDirectVisualPreferenceMigratesOnlyAfterWindowCaptureAnswers()
    {
        Launch(Flash).Observe("Ready");
        File.WriteAllText(Record, "dcomp");
        var migrated = Launch();
        Assert.Equal(Wgc, migrated.Selected);
        Assert.NotEmpty(migrated.Notice);
        Assert.Equal("pending", File.ReadAllText(Record));
        migrated.Observe("Ready");
        Assert.Equal("wgc", File.ReadAllText(Record));
    }

    [Fact]
    public void SafeWindowCaptureDoesNotReplaceTheGpuRecord()
    {
        Launch(Gpu).Observe("Ready");
        var safe = new DevBackendPreference(Root, Local, null, true, graphicsSafe: true);
        Assert.Equal(Wgc, safe.Selected);
        safe.Observe("Ready");
        Assert.Equal("gpu", File.ReadAllText(Record));
        Assert.Equal(Gpu, Launch().Selected);
    }

    [Fact]
    public void TrialAndOrdinaryPlayerChoicesAreIndependent()
    {
        string trial = Path.Combine(_temp, "tmp", "runtime-dev", "trials", "cf7_agent_r4_rc1_abcdef");
        Launch(Flash).Observe("Ready");
        new DevBackendPreference(Root, trial, Gpu, true).Observe("PrewarmHandshakeHeld");
        Assert.Equal(Flash, Launch().Selected);
        Assert.Equal(Gpu, new DevBackendPreference(Root, trial, null, true).Selected);
    }

    [Fact]
    public void AbsentSidecarAndMalformedRecordsCanOnlyRecoverToFlash()
    {
        Launch(Wgc).Observe("Ready");
        var noSidecar = Launch(installed: false);
        Assert.Equal(Flash, noSidecar.Selected);
        Assert.NotEmpty(noSidecar.Notice);
        File.WriteAllText(Record, "swf2es-0.1.72-visual");
        var stale = Launch();
        Assert.Equal(Flash, stale.Selected);
        Assert.NotEmpty(stale.Notice);
        File.WriteAllText(Record, new string('x', 128));
        var malformed = Launch();
        Assert.False(malformed.CanRemember);
        Assert.Equal(Flash, malformed.Selected);
        malformed.Observe("Ready");
        Assert.Equal(128, new FileInfo(Record).Length);
    }

    [Fact]
    public void RememberedChoiceIsScopedByProfileAndNormalizedCheckout()
    {
        Launch(Wgc).Observe("Ready");
        Assert.Equal(Flash, new DevBackendPreference(Root + "-other", Local, null, true).Selected);
        Assert.Equal(Flash, new DevBackendPreference(Root, Local + "-other", null, true).Selected);
        Assert.Equal(Wgc, new DevBackendPreference(Root.ToUpperInvariant() + Path.DirectorySeparatorChar,
            Local, null, true).Selected);
    }

    [Theory]
    [InlineData(Flash)]
    [InlineData(Wgc)]
    [InlineData(Gpu)]
    public void OnlyAnOrdinaryUiSwitchPassesTheConfirmationTicket(string target)
    {
        foreach (bool candidate in new[] { false, true })
        {
            var ordinary = DevBackendSwitch.BuildRestart(Root, candidate, target, remember: true);
            Assert.Equal(target, ordinary.Environment[DevSwfBackend.RememberKey]);
            if (!candidate) Assert.Equal(target, ordinary.Environment[DevSwfBackend.RestartKey]);
            var once = DevBackendSwitch.BuildRestart(Root, candidate, target, remember: false);
            Assert.False(once.Environment.ContainsKey(DevSwfBackend.RememberKey));
            Assert.False(once.Environment.ContainsKey(DevSwfBackend.SafeKey));
        }
    }
}
