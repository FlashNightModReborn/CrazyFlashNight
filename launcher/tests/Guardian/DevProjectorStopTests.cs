using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using CF7Launcher.Guardian;
using Xunit;

namespace CF7Launcher.Tests.Guardian;

public sealed class DevProjectorStopTests
{
    // A private, hidden process that only reads this test's redirected stdin.
    // Never attach to an existing game, use the user's stop ID or touch a profile.
    private sealed class Child : IDisposable
    {
        internal readonly ProcessManager Manager = new("unused.exe", "unused.swf");
        internal readonly string Id = Guid.NewGuid().ToString("N");
        internal readonly Process Target;

        internal Child(bool developer = true, string overrideId = null)
        {
            Target = Process.Start(new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "cmd.exe"), "/d /q")
            {
                CreateNoWindow = true,
                UseShellExecute = false,
                RedirectStandardInput = true,
                StandardInputEncoding = Encoding.ASCII,
                RedirectStandardOutput = true,
                RedirectStandardError = true
            }) ?? throw new InvalidOperationException("Cannot create test child.");
            const BindingFlags fields = BindingFlags.Instance | BindingFlags.NonPublic;
            typeof(ProcessManager).GetField("_flashProcess", fields)!.SetValue(Manager, Target);
            if (developer) typeof(ProcessManager).GetField("_devStopId", fields)!.SetValue(Manager, overrideId ?? Id);
        }

        internal void Exit(int code)
        {
            Target.StandardInput.WriteLine("exit " + code);
            Target.StandardInput.Close();
        }

        public void Dispose()
        {
            try
            {
                if (!Target.HasExited)
                {
                    Target.StandardInput.Close();
                    if (!Target.WaitForExit(1000)) Target.Kill();
                }
            }
            finally { Manager.Dispose(); }
        }
    }

    [Fact]
    public void NullOrDifferentProcessObjectCannotSignalEvenTheSamePid()
    {
        using var child = new Child();
        using var samePid = Process.GetProcessById(child.Target.Id);
        using var stop = new EventWaitHandle(false, EventResetMode.ManualReset, @"Local\CF7DevStop_" + child.Id);
        Assert.False(child.Manager.TryStopDevelopmentProjector(null));
        Assert.False(child.Manager.TryStopDevelopmentProjector(samePid));
        Assert.False(stop.WaitOne(0));
        Assert.False(child.Target.HasExited);
    }

    [Fact]
    public void OrdinaryPlayerCannotEnterDevelopmentStop()
    {
        using var child = new Child(developer: false);
        Assert.False(child.Manager.TryStopDevelopmentProjector(child.Target));
        Assert.False(child.Target.HasExited);
    }

    [Fact]
    public void ASessionIdOutsideTheProjectorWireFormatCannotAuthorizeReuse()
    {
        using var child = new Child(overrideId: Guid.NewGuid().ToString("D"));
        child.Exit(0);
        Assert.True(child.Target.WaitForExit(5000));
        Assert.False(child.Manager.TryStopDevelopmentProjector(child.Target));
    }

    [Theory]
    [InlineData(0, true)]
    [InlineData(2, false)]
    [InlineData(-1, false)]
    public void AnAlreadyExitedChildStillRequiresTheCleanExitCode(int code, bool allowed)
    {
        using var child = new Child();
        child.Exit(code);
        Assert.True(child.Target.WaitForExit(5000));
        Assert.Equal(code, child.Target.ExitCode);
        Assert.Equal(allowed, child.Manager.TryStopDevelopmentProjector(child.Target));
    }

    [Theory]
    [InlineData(0, true)]
    [InlineData(2, false)]
    public async Task SignalOnlyThisSessionAndRequireCleanExitBeforeReuse(int code, bool allowed)
    {
        using var child = new Child();
        using var stop = new EventWaitHandle(false, EventResetMode.ManualReset, @"Local\CF7DevStop_" + child.Id);
        using var unrelated = new EventWaitHandle(false, EventResetMode.ManualReset,
            @"Local\CF7DevStop_" + Guid.NewGuid().ToString("N"));
        Task<bool> stopping = Task.Factory.StartNew(() => child.Manager.TryStopDevelopmentProjector(child.Target),
            CancellationToken.None, TaskCreationOptions.LongRunning, TaskScheduler.Default);
        bool signaled = stop.WaitOne(5000);
        if (!child.Target.HasExited) child.Exit(code);
        bool actual = await stopping;
        Assert.True(signaled);
        Assert.False(unrelated.WaitOne(0));
        Assert.True(child.Target.HasExited);
        Assert.Equal(code, child.Target.ExitCode);
        Assert.Equal(allowed, actual);
    }

    [Fact]
    public void UnresponsiveChildIsTerminatedWithoutAuthorizingReuse()
    {
        using var child = new Child();
        using var stop = new EventWaitHandle(false, EventResetMode.ManualReset, @"Local\CF7DevStop_" + child.Id);
        // No response to the event. The real grace period must end in forced_unknown.
        Assert.False(child.Manager.TryStopDevelopmentProjector(child.Target));
        Assert.True(stop.WaitOne(0));
        Assert.True(child.Target.WaitForExit(5000));
        Assert.NotEqual(0, child.Target.ExitCode);
        Assert.False(child.Manager.TryStopDevelopmentProjector(child.Target));
    }

    [Fact]
    public void AnErrorDoesNotAuthorizeAWelcomePageRestart()
    {
        foreach (string current in new[] { "swf2es-0.1.75", "swf2es-0.1.75-visual" })
            Assert.False(DevBackendSwitch.CanSwitch(current, "fp20", "Error", silent: false, busy: false));
    }
}
