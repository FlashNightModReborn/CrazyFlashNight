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
    private const string Wgc = "swf2es-0.1.78";
    private const string Visual = Wgc + "-visual";
    private const string Gpu = Wgc + "-gpu";
    private const string Trial = "cf7_agent_r4_rc1_302bfc";

    [Fact]
    public void SwitchableTrialAdmitsInitialCloneAndImportedHeadWithoutClaimingSaveAuthority()
    {
        string root = Directory.CreateTempSubdirectory("rc1-clone-").FullName;
        try
        {
            string saves = Directory.CreateDirectory(Path.Combine(root, "saves")).FullName;
            string heads = Directory.CreateDirectory(Path.Combine(saves, "slots-v1")).FullName;
            string seed = Path.Combine(saves, Trial + ".json");
            string head = Path.Combine(heads, Trial + ".json");
            Assert.False(DevSwfBackend.HasSwitchableSave(root, Trial));
            File.WriteAllText(seed, "{}");
            Assert.True(DevSwfBackend.HasSwitchableSave(root, Trial));
            Assert.False(File.Exists(head));
            Assert.False(DevSwfBackend.HasSwitchableSave(root, "../" + Trial));
            File.WriteAllText(head, "{}");
            File.Delete(seed);
            Assert.True(DevSwfBackend.HasSwitchableSave(root, Trial));
        }
        finally { Directory.Delete(root, recursive: true); }
    }

    [Fact]
    public void DeployedGitStartsOnFlashEvenWithStaleDeveloperFlags()
    {
        Assert.Equal(Flash, DevSwfBackend.Resolve(false, true, null, Wgc, "texture-only", "1"));
        Assert.Equal(Flash, DevSwfBackend.Resolve(false, false, null, Wgc, "wgc", null));
        Assert.False(DevBackendSwitch.InterpolatesMotion(null));
    }

    [Theory]
    [InlineData(Wgc)]
    [InlineData(Gpu)]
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
    public void GpuAndLegacyDCompCannotBeCombinedOrSelectedByAnIneligibleCaller()
    {
        Assert.Equal(Gpu, DevSwfBackend.Resolve(true, true, null, Wgc, "gpu-world", "0", trial: true));
        Assert.Throws<InvalidOperationException>(() => DevSwfBackend.Resolve(true, true, null, Wgc, "gpu-world", "1"));
        Assert.Throws<InvalidOperationException>(() => DevSwfBackend.Resolve(true, false, null, Wgc, "gpu-world", "0"));
        Assert.Throws<InvalidOperationException>(() => DevSwfBackend.Resolve(false, true, Visual, null, null, null));
        Assert.Throws<ArgumentException>(() => DevBackendSwitch.BuildRestart("root", false, Visual));
        Assert.Throws<ArgumentException>(() => DevBackendSwitch.BuildRestart("root", true, Visual));
        Assert.False(DevBackendSwitch.CanSwitch(Flash, Visual, "Idle", false, false));
    }

    [Theory]
    [InlineData("cf7_agent_r4_f1_123abc")]
    [InlineData("cf7_agent_r4_g103_123abc")]
    [InlineData("cf7_agent_r4_w33_123abc")]
    [InlineData("cf7_agent_r4_rc1_123ABC")]
    [InlineData("cf7_agent_r4_rc1_123abc/../other")]
    [InlineData("cf7_agent_r4_rc1_123abc\n")]
    [InlineData("crazyflasher7_saves")]
    public void LockedAndInvalidSlotsNeverEnterARestart(string slot)
    {
        Assert.False(DevSwfBackend.IsSwitchableSlot(slot));
        Assert.Throws<ArgumentException>(() => DevBackendSwitch.BuildRestart("root", true, Gpu, true, slot));
    }

    [Theory]
    [InlineData(Flash)]
    [InlineData(Wgc)]
    [InlineData(Gpu)]
    public void TrialRestartRetainsOnlyTheValidatedSlotAndRequestedMode(string target)
    {
        Assert.True(DevSwfBackend.IsSwitchableSlot(Trial));
        Assert.Throws<ArgumentException>(() => DevBackendSwitch.BuildRestart("root", false, target, true, Trial));
        var next = DevBackendSwitch.BuildRestart("root", true, target, true, Trial);
        Assert.Equal(Trial, next.Environment[DevSwfBackend.TrialSlotKey]);
        Assert.Equal(target, next.Environment[DevSwfBackend.RememberKey]);
        Assert.Equal(target, DevSwfBackend.Resolve(true, true, null,
            next.Environment["CF7_DEV_MAIN_BACKEND"], next.Environment["CF7_DEV_MAIN_SOURCE"], null, trial: true));
        Assert.DoesNotContain(Trial, next.ArgumentList);
        Assert.False(next.Environment.ContainsKey("CF7_DEV_GPU_ROOT_PACE"));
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

    [Fact]
    public void RejectOtherCandidatesVersionBeforeSwitch()
    {
        string other = Wgc.EndsWith("75", StringComparison.Ordinal) ? "swf2es-0.1.78" : "swf2es-0.1.75";
        foreach (string mode in new[] { other, other + "-gpu", other + "-visual" })
            NoUnrecognizedModeCanScheduleARestart(mode);
        Assert.Throws<InvalidOperationException>(() =>
            DevSwfBackend.Resolve(true, true, null, other, "wgc", null));
    }

    [Theory]
    [InlineData("swf2es-0.1.75")]
    [InlineData("swf2es-0.1.75-visual")]
    [InlineData("swf2es-0.1.72")]
    [InlineData(Wgc + "-gpu-unknown")]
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
    [InlineData(Flash)]
    [InlineData(Wgc)]
    [InlineData(Gpu)]
    public void DeployedAndCandidateReentryUseDistinctVerifiedEntrypoints(string target)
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
        Assert.Equal(Path.Combine(Environment.SystemDirectory, "WindowsPowerShell", "v1.0", "powershell.exe"), isolated.FileName);
        Assert.Contains(Path.Combine(root, "automation", "start.ps1"), isolated.ArgumentList);
        Assert.DoesNotContain("-ReuseOnly", isolated.ArgumentList);
        Assert.Equal("-CandidateRoot", isolated.ArgumentList[^2]);
        Assert.Equal(Directory.GetParent(Path.TrimEndingDirectorySeparator(AppContext.BaseDirectory)).FullName,
            isolated.ArgumentList.Last());
        Assert.Equal(target, DevSwfBackend.Resolve(true, true, null,
            isolated.Environment["CF7_DEV_MAIN_BACKEND"], isolated.Environment["CF7_DEV_MAIN_SOURCE"], null));
        Assert.False(isolated.Environment.ContainsKey(DevSwfBackend.RestartKey));
        Assert.False(isolated.Environment.ContainsKey("CF7_DEV_TRIAL_SLOT"));
    }

    [Fact]
    public void BusyOrActiveGameRejectsSwitchWhileSilentPrewarmCanBeCancelled()
    {
        Assert.True(DevBackendSwitch.CanSwitch(Flash, Gpu, "Idle", false, false));
        Assert.True(DevBackendSwitch.CanSwitch(Visual, Wgc, "Prewarm", true, false));
        Assert.False(DevBackendSwitch.CanSwitch(Wgc, Flash, "Playing", false, false));
        Assert.False(DevBackendSwitch.CanSwitch(Wgc, Flash, "Idle", false, true));
        Assert.False(DevBackendSwitch.CanSwitch(Wgc, Wgc, "Idle", false, false));
    }
}
