using System;
using System.Collections.Concurrent;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;
using CF7Launcher.Bus;
using CF7Launcher.Diagnostic;
using CF7Launcher.Guardian;
using CF7Launcher.Tests.Save;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Guardian;

public sealed class LaunchChoiceLifetimeTests
{
    private const BindingFlags Private = BindingFlags.Instance | BindingFlags.NonPublic;
    private static object Get(object owner, string field) => owner.GetType().GetField(field, Private)!.GetValue(owner);
    private static void Set(object owner, string field, object value) => owner.GetType().GetField(field, Private)!.SetValue(owner, value);
    private static void Call(object owner, string method, params object[] args) =>
        owner.GetType().GetMethod(method, Private)!.Invoke(owner, args);

    // There is no real player, WebView, TCP listener or save root. The UI dispatcher
    // executes the real Reset callback. On Idle, install a synthetic cold connection
    // to observe the accepted slot without spawning any process.
    private sealed class Launch : IDisposable
    {
        private readonly GuardianForm form = new();
        private readonly XmlSocketServer server;
        private readonly ProcessManager manager = new("unused.exe", "unused.swf",
            _ => throw new InvalidOperationException("Fixture must not spawn a player"));
        public readonly GameLaunchFlow Flow;
        public readonly ConcurrentQueue<JObject> Replies = new();
        public int Restarts;
        public int Idles;
        public Launch()
        {
            _ = form.Handle;
            var router = new MessageRouter();
            server = new XmlSocketServer(router, AllowLoopbackXmlSocketPeerAuthority.Instance);
            Flow = new GameLaunchFlow(server, router, manager, new WindowManager(), form, null, null, null, null);
            Flow.OnStateChanged += (state, _, silent) =>
            {
                if (state != nameof(GameLaunchFlow.State.Idle)) return;
                ++Idles;
                if (!silent) return;
                ++Restarts;
                Set(Flow, "_currentAttemptId", "fresh");
                Set(Flow, "_state", GameLaunchFlow.State.WaitingConnect);
            };
        }
        public void Hold(string attempt)
        {
            Set(Flow, "_state", GameLaunchFlow.State.WaitingHandshake);
            Set(Flow, "_currentAttemptId", attempt);
            var capabilities = SettingsCanonicalTests.LiveCapabilities();
            capabilities["saveStoreProtocol"] = 1;
            Call(Flow, "HandleBootstrapHandshakeAsync", capabilities, server.CurrentGeneration,
                new Action<string>(s => Replies.Enqueue(JObject.Parse(s))));
            Assert.Equal("PrewarmHandshakeHeld", Flow.CurrentState);
        }
        public void Expire() => Set(Flow, "_heldHandshakeReceivedMs", Environment.TickCount64 - GameLaunchFlow.HeldHandshakeBudgetMs);
        public void PumpUntilIdle()
        {
            long deadline = Environment.TickCount64 + 4000;
            while (Idles == 0 && Environment.TickCount64 < deadline)
            {
                Application.DoEvents();
                Thread.Sleep(1);
            }
            Assert.Equal(1, Idles);
        }
        public void Dispose()
        {
            Call(Flow, "CancelPrewarmDeadlineLocked");
            Call(Flow, "CancelWaitTimerLocked");
            Set(Flow, "_state", GameLaunchFlow.State.Idle);
            server.Dispose();
            manager.Dispose();
            form.Dispose();
        }
    }

    [Fact]
    public void HoldCapIsIndependentOfColdCompilationBudget()
    {
        Assert.Equal(45000, GameLaunchFlow.HeldHandshakeBudgetMs);
        long received = (long)int.MaxValue + 1;
        Assert.False(GameLaunchFlow.HeldHandshakeExpired(received + 44999, received));
        Assert.True(GameLaunchFlow.HeldHandshakeExpired(received + 45000, received));
        Assert.True(GameLaunchFlow.HeldHandshakeExpired(received + 90000, received));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void ExpiryAtClickOrConsumeResumesOnlyFirstSelectionOnce(bool atConsume) => R1UiAdapterTests.Sta(() =>
    {
        using var launch = new Launch();
        launch.Hold("old");
        if (atConsume) launch.Flow.BeforeHeldTransitionFenceForTests = launch.Expire;
        else launch.Expire();
        launch.Flow.StartGameFromBootstrap("cf7_agent_first", true, true);
        launch.Flow.StartGameFromBootstrap("cf7_agent_duplicate", false, true);
        launch.Flow.OnJsRevealOk();
        launch.PumpUntilIdle();

        Assert.Equal(1, launch.Restarts);
        Assert.Equal("fresh", Get(launch.Flow, "_currentAttemptId"));
        Assert.Equal("cf7_agent_first", Get(launch.Flow, "_pendingSlot"));
        Assert.Equal("load", Get(launch.Flow, "_frontdoorMode"));
        Assert.False((bool)Get(launch.Flow, "_revealWaitingJs"));
        Assert.True((bool)Get(launch.Flow, "_revealWaitingFlash"));
        var old = Assert.Single(launch.Replies);
        Assert.False(old.Value<bool>("success"));
        Assert.Equal("prewarm_held_deadline", (string)old["error"]);
        Assert.Null(old["snapshot"]);
        Assert.Null(Get(launch.Flow, "_launchChoice"));
    });

    [Fact]
    public void RetiredHoldTimerDoesNotCancelReplacementOfSameAttempt() => R1UiAdapterTests.Sta(() =>
    {
        using var launch = new Launch();
        launch.Hold("shared");
        var stale = Get(launch.Flow, "_heldDeadline");
        Assert.NotNull(stale);
        launch.Hold("shared");
        Set(launch.Flow, "_heldHandshakeGeneration", 2);
        Call(launch.Flow, "ArmHeldDeadlineLocked");
        Call(launch.Flow, "OnHeldDeadlineFired", stale);
        Assert.Equal("PrewarmHandshakeHeld", launch.Flow.CurrentState);
        Assert.False((bool)Get(launch.Flow, "_recyclingPrewarm"));
        Assert.NotNull(Get(launch.Flow, "_heldHandshakeCallback"));
        Assert.Empty(launch.Replies);
    });

    [Fact]
    public void TimerThenClickWhileResettingStillResumesOnce() => R1UiAdapterTests.Sta(() =>
    {
        using var launch = new Launch();
        launch.Hold("held");
        Call(launch.Flow, "OnHeldDeadlineFired", Get(launch.Flow, "_heldDeadline"));
        Assert.True(SpinWait.SpinUntil(() => launch.Flow.CurrentState == "Resetting", TimeSpan.FromSeconds(3)));
        launch.Flow.StartGame("cf7_agent_waiting");
        launch.PumpUntilIdle();
        Assert.Equal(1, launch.Restarts);
        Assert.Equal("cf7_agent_waiting", Get(launch.Flow, "_pendingSlot"));
        Assert.Single(launch.Replies);
    });

    [Fact]
    public void ManualResetRevokesQueuedContinuationAndDoesNotDefaultSlot() => R1UiAdapterTests.Sta(() =>
    {
        using var launch = new Launch();
        launch.Hold("cancel");
        launch.Expire();
        launch.Flow.StartGame("cf7_agent_cancel");
        Assert.True(SpinWait.SpinUntil(() => launch.Flow.CurrentState == "Resetting", TimeSpan.FromSeconds(3)));
        launch.Flow.Reset(null, "cancel");
        launch.PumpUntilIdle();
        Assert.Equal(0, launch.Restarts);
        Assert.Equal("Idle", launch.Flow.CurrentState);
        Assert.Null(Get(launch.Flow, "_pendingSlot"));
        Assert.Null(Get(launch.Flow, "_launchChoice"));
    });

    [Fact]
    public void ANewPlayerCanCommitADifferentSlotButCannotClearAnOlderUnknownExit()
    {
        var ledger = new ProcessManager.SaveExits();
        var clean = new ProcessManager.ExitEvidence(true, false);
        ledger.Dispatch("cf7_agent_a");
        ledger.Retire(default);
        ledger.Dispatch("cf7_agent_b");
        ledger.Dispatch("cf7_agent_A");
        Assert.False(ledger.For("cf7_agent_b",clean).Confirmed);
        ledger.Retire(clean);
        Assert.Equal(clean, ledger.For("cf7_agent_b",default));
        Assert.False(ledger.For("cf7_agent_a",clean).Confirmed);
    }

    [Fact]
    public void SaveOwnersDoNotBorrowALaterCleanExit()
    {
        var clean = new ProcessManager.ExitEvidence(true, false);
        var forced = new ProcessManager.ExitEvidence(true, true);
        var unknown = default(ProcessManager.ExitEvidence);
        Assert.Equal(clean, clean.Combine(clean));
        Assert.Equal(unknown, unknown.Combine(clean));
        Assert.Equal(unknown, clean.Combine(unknown));
        Assert.Equal(unknown, forced.Combine(unknown).Combine(clean));
        Assert.Equal(forced, forced.Combine(clean));
        Assert.Equal(forced, clean.Combine(forced));
    }

    [Theory]
    [InlineData("save_recovery_required", "CF7-LAUNCH-SAVE-RECOVERY")]
    [InlineData("cf6_progress_conflict", "CF7-LAUNCH-SAVE-RECOVERY")]
    [InlineData("settings_operation_unresolved", "CF7-LAUNCH-SETTINGS-RECOVERY")]
    [InlineData("dev_projector_exit_unconfirmed", "CF7-LAUNCH-PROJECTOR-EXIT")]
    [InlineData("flash_exit_unconfirmed", "CF7-LAUNCH-FLASH-EXIT")]
    public void SpecificFailureHasItsOwnGuidance(string reason, string code)
    {
        Assert.Equal(code, StartupFailureReporter.CodeForLaunchFlowReason(reason));
        Assert.NotEqual(StartupFailureReporter.RecommendationForLaunchFlowReason("other"),
            StartupFailureReporter.RecommendationForLaunchFlowReason(reason));
    }

    private sealed class Child : Panel
    {
        public int Closes;
        protected override void WndProc(ref Message message)
        {
            if (message.Msg == 0x10) { ++Closes; return; }
            base.WndProc(ref message);
        }
    }

    [Fact]
    public void AttachedShutdownChecksBothProcessAndExactParentWithoutEnablingChild() => R1UiAdapterTests.Sta(() =>
    {
        using var host = new Panel();
        using var wrong = new Panel();
        using var source = new Child { Enabled = false, Parent = host };
        _ = host.Handle;
        _ = wrong.Handle;
        _ = source.Handle;
        var windows = new WindowManager();
        var pid = Environment.ProcessId;
        Set(windows, "_currentFlashPid", pid);
        Set(windows, "_flashProcessId", (uint)pid);
        Set(windows, "_flashHwnd", source.Handle);
        Set(windows, "_hostPanel", wrong);
        Assert.False(windows.TryRequestAttachedClose((uint)pid));
        Set(windows, "_hostPanel", host);
        Assert.False(windows.TryRequestAttachedClose((uint)pid + 1));
        Assert.True(windows.TryRequestAttachedClose((uint)pid));
        Application.DoEvents();
        Assert.Equal(1, source.Closes);
        Assert.False(source.Enabled);
    });
}
