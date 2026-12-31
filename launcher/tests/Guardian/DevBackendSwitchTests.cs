using System;
using System.IO;
using System.Linq;
using CF7Launcher.Config;
using CF7Launcher.Guardian;
using Xunit;

namespace CF7Launcher.Tests.Guardian;

public sealed class DevBackendSwitchTests
{
    private const string Flash = "fp20";
    private const string Wgc = "swf2es-0.1.75";
    private const string Visual = Wgc + "-visual";

    [Fact]
    public void DeployedGitStartsOnFlashEvenWithStaleDeveloperFlags()
    {
        Assert.Equal(Flash, DevSwfBackend.Resolve(false, true, null, Wgc, "texture-only", "1"));
        Assert.Equal(Flash, DevSwfBackend.Resolve(false, false, null, Wgc, "wgc", null));
        Assert.False(DevBackendSwitch.InterpolatesMotion(null));
    }

    [Theory]
    [InlineData(Wgc)]
    [InlineData(Visual)]
    public void OnlyEligibleInteractiveGitCanRequestADeployedRestart(string target)
    {
        Assert.Throws<InvalidOperationException>(() =>
            DevSwfBackend.Resolve(false, false, target, null, null, null));
        Assert.Equal(target, DevSwfBackend.Resolve(false, true, target, "fp20", "texture-probe", "1"));
        Assert.Equal(Flash, DevSwfBackend.Resolve(true, true, target, "fp20", null, null));
    }

    [Theory]
    [InlineData("texture", "1")]
    [InlineData("texture-probe", "0")]
    [InlineData("texture-only", null)]
    [InlineData("texture-only", "0")]
    public void CandidateRejectsTheRetiredMediaRoutes(string source, string visual) =>
        Assert.Throws<InvalidOperationException>(() =>
            DevSwfBackend.Resolve(true, true, null, Wgc, source, visual));

    [Theory]
    [InlineData(null)]
    [InlineData(Flash)]
    [InlineData(Wgc)]
    public void CandidateCannotSilentlyLoseTrialSlotIsolation(string requested)
    {
        Assert.Throws<InvalidOperationException>(() =>
            DevSwfBackend.Resolve(true, false, null, requested, null, null, trial: true));
        Assert.Equal(requested ?? Flash,
            DevSwfBackend.Resolve(true, true, null, requested, null, null, trial: true));
        Assert.Equal(Flash, DevSwfBackend.Resolve(false, false, null, requested, null, null, trial: true));
    }

    [Fact]
    public void CandidateUsesAnExplicitChoiceAndKeepsTheTwoPresentationPaths()
    {
        Assert.Equal(Flash, DevSwfBackend.Resolve(true, true, null, null, null, null));
        Assert.Equal(Wgc, DevSwfBackend.Resolve(true, true, null, Wgc, "wgc", "1"));
        Assert.Equal(Visual, DevSwfBackend.Resolve(true, true, null, Wgc, "texture-only", "1"));
        Assert.Throws<InvalidOperationException>(() =>
            DevSwfBackend.Resolve(true, false, null, Wgc, "wgc", null));
        Assert.Equal(Path.Combine(AppContext.BaseDirectory, "swf2es", "CF7.Swf2Es.Dev.exe"),
            DevSwfBackend.Projector);
    }

    [Theory]
    [InlineData("swf2es-0.1.72")]
    [InlineData(Wgc + "-gpu")]
    [InlineData(Wgc + "-bare")]
    [InlineData(Wgc + "-raster")]
    [InlineData(Wgc + "-direct")]
    [InlineData(Wgc + "-probe")]
    [InlineData("unknown")]
    public void NoUnrecognizedModeCanScheduleARestart(string value)
    {
        Assert.False(DevBackendSwitch.CanSwitch(Flash, value, "Idle", false, false));
        Assert.Throws<ArgumentException>(() => DevBackendSwitch.BuildRestart("root", false, value));
        Assert.Throws<InvalidOperationException>(() =>
            DevSwfBackend.Resolve(false, true, value, null, null, null));
    }

    [Theory]
    [InlineData(Flash, "FP20")]
    [InlineData(Wgc, "Swf2Es")]
    [InlineData(Visual, "Swf2EsDirect")]
    public void DeployedAndCandidateReentryUseDistinctVerifiedEntrypoints(string target, string option)
    {
        string root = Path.Combine(Path.GetTempPath(), "git 开发", "resources");
        var normal = DevBackendSwitch.BuildRestart(root, false, target);
        Assert.False(normal.UseShellExecute);
        Assert.Equal(Path.Combine(root, "CRAZYFLASHER7MercenaryEmpire.exe"), normal.FileName);
        Assert.Equal(root, normal.WorkingDirectory);
        Assert.Empty(normal.ArgumentList);
        Assert.DoesNotContain(normal.Environment.Keys, k => k.StartsWith("CF7_DEV_", StringComparison.OrdinalIgnoreCase));
        var restart = normal.Environment.TryGetValue(DevSwfBackend.RestartKey, out var value) ? value : null;
        Assert.Equal(target, DevSwfBackend.Resolve(false, true, restart, null, null, null));
        var isolated = DevBackendSwitch.BuildRestart(root, true, target);
        Assert.Contains(Path.Combine(root, "automation", "dev.ps1"), isolated.ArgumentList);
        Assert.Contains("-ReuseOnly", isolated.ArgumentList);
        Assert.Equal(option, isolated.ArgumentList.Last());
        Assert.Equal(target == Visual ? "1" : "0", isolated.Environment["CF7_DEV_VISUAL_HUD"]);
        Assert.Equal(target == Flash ? "0" : "1", isolated.Environment["CF7_DEV_INTERNAL_DRS"]);
        Assert.False(isolated.Environment.ContainsKey(DevSwfBackend.RestartKey));
        Assert.False(isolated.Environment.ContainsKey("CF7_DEV_TRIAL_SLOT"));
    }

    [Fact]
    public void BusyOrActiveGameRejectsSwitchWhileSilentPrewarmCanBeCancelled()
    {
        Assert.True(DevBackendSwitch.CanSwitch(Flash, Visual, "Idle", false, false));
        Assert.True(DevBackendSwitch.CanSwitch(Visual, Wgc, "Prewarm", true, false));
        Assert.False(DevBackendSwitch.CanSwitch(Wgc, Flash, "Playing", false, false));
        Assert.False(DevBackendSwitch.CanSwitch(Wgc, Flash, "Idle", false, true));
        Assert.False(DevBackendSwitch.CanSwitch(Wgc, Wgc, "Idle", false, false));
    }
}
