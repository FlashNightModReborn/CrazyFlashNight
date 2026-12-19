using System;
using CF7Launcher.Guardian;
using Xunit;

namespace CF7Launcher.Tests.Guardian;

public sealed class AppActivationStateTests
{
    [Fact]
    public void RepeatedRawLossDoesNotRestartPresentationGrace()
    {
        var state = new AppActivationState();
        state.OnActivateApp(false, 1000);
        Assert.True(state.IsAppActiveAt(1199));
        state.OnActivateApp(false, 1199);
        Assert.False(state.IsAppActiveAt(1200));
        state.OnActivateApp(false, 9000);
        Assert.False(state.IsAppActiveAt(9000));
        Assert.False(state.RawAppActive);
    }

    [Fact]
    public void ForegroundObservationRecoversProjectionWithoutInventingRawActivation()
    {
        var state = new AppActivationState();
        state.OnActivateApp(false, 1000);
        Assert.False(state.IsAppActiveAt(2000));
        state.ObserveSessionForeground(true, 2000);
        Assert.True(state.IsAppActiveAt(2000));
        Assert.False(state.RawAppActive);
    }

    [Fact]
    public void ExternalOrNullObservationDoesNotInheritStaleRawActiveForever()
    {
        var state = new AppActivationState();
        state.OnActivateApp(true, 1000);
        state.ObserveSessionForeground(false, 1100);
        for (int tick = 1133; tick < 2000; tick += 33)
            state.ObserveSessionForeground(false, tick);
        Assert.False(state.IsAppActiveAt(2000));
        Assert.True(state.RawAppActive);
    }

    [Fact]
    public void ARealNewLossGetsItsOwnGraceButRepeatedSamplesDoNot()
    {
        var state = new AppActivationState();
        state.OnActivateApp(false, 1000);
        state.ObserveSessionForeground(true, 1500);
        state.ObserveSessionForeground(false, 1600);
        Assert.True(state.IsAppActiveAt(1799));
        state.OnActivateApp(false, 1799);
        Assert.False(state.IsAppActiveAt(1800));
        Assert.False(state.RawAppActive);
    }

    [Fact]
    public void RapidRawLossIsStillRecordedWhenForegroundSamplingMissesTheGap()
    {
        var state = new AppActivationState();
        state.ObserveSessionForeground(true, 1000);
        state.OnActivateApp(false, 1001);
        Assert.False(state.RawAppActive);
        state.ObserveSessionForeground(true, 1002);
        Assert.False(state.RawAppActive);
        Assert.True(state.IsAppActiveAt(1002));
        // Raw notification delivery/revocation remains GuardianForm's responsibility.
        state.OnActivateApp(true, 1003);
        Assert.True(state.RawAppActive);
    }

    [Fact]
    public void MinimizeRemainsOrthogonalToRawAndForegroundProjection()
    {
        var state = new AppActivationState();
        state.OnActivateApp(false, 1000);
        state.OnMinimizeChanged(true);
        state.ObserveSessionForeground(true, 2000);
        Assert.True(state.IsMinimized);
        Assert.True(state.IsAppActiveAt(2000));
        Assert.False(state.RawAppActive);
        state.OnMinimizeChanged(false);
        Assert.False(state.IsMinimized);
        Assert.False(state.RawAppActive);
    }

    [Fact]
    public void GraceSurvivesTickCountRollover()
    {
        var state = new AppActivationState();
        int start = int.MaxValue - 100;
        state.OnActivateApp(false, start);
        Assert.True(state.IsAppActiveAt(unchecked(start + 199)));
        state.OnActivateApp(false, unchecked(start + 199));
        Assert.False(state.IsAppActiveAt(unchecked(start + 200)));
    }

    [Fact]
    public void UnknownBackwardClockDoesNotGrantPresentation()
    {
        var state = new AppActivationState();
        state.OnActivateApp(false, 1000);
        Assert.False(state.IsAppActiveAt(999));
    }
}
