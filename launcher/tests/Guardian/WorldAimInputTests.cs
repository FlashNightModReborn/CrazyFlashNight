using System;
using System.Drawing;
using System.Reflection;
using System.Windows.Forms;
using CF7Launcher.Guardian.InputOwnership;
using CF7Launcher.Guardian.WorldCompositor;
using Xunit;

namespace CF7Launcher.Tests.Guardian;

// Managed authority/geometry tests. These do not claim a real pointer post,
// Flash frame, HUD hit-test or compositor timing has been exercised.
public sealed class WorldAimInputTests
{
    private sealed class AimSink : IWorldPointerSink
    {
        internal int Sends;
        internal int RightEdges, RightFlags;
        public PointerPostStatus Send(in PointerPacket packet, Point point)
        {
            Sends++;
            if (packet.Message is 0x204 or 0x205) RightEdges++;
            if ((packet.Flags & 2) != 0) RightFlags++;
            return PointerPostStatus.Posted;
        }
        public bool RaiseMinEpoch(uint epoch) => true;
        public long EndpointConsumedSeq => 0;
    }

    private sealed class AimHud : IWorldHudInput
    {
        internal bool Covers;
        public object HitTest(Point screen) => Covers ? this : null!;
        public void Dispatch(int message, Point screen, uint data, object target) { }
        public void Cancel() { }
    }

    [Fact]
    public void PostedWorldLeftHasToBeginInWorldAndCannotReenterAfterHud()
    {
        var input = Game();
        using var source = new Form { ClientSize = new Size(1024, 576) };
        var sink = new AimSink();
        using var surface = new WorldCompositionSurface(() => source.Handle, sink, physicalButtons: () => 0);
        surface.ClientSize = new Size(1024, 576);
        surface.Input.BindPassiveInput(input, () => true);
        surface.Show();
        var hud = new AimHud { Covers = true };
        surface.Input.SetHudInput(hud);
        Point p = surface.PointToScreen(new Point(400, 200));
        Assert.Equal("0", PollLeft(input, 1));
        surface.Input.IntakePointer(0x201, p, 0);
        surface.Input.IntakePointer(0x202, p, 0);
        surface.Input.Drain();
        Assert.Equal("0", PollLeft(input, 2));
        hud.Covers = false;
        surface.Input.IntakePointer(0x201, p, 0);
        surface.Input.Drain();
        Assert.Equal("1", PollLeft(input, 3));
        hud.Covers = true;
        surface.Input.IntakePointer(0x200, p, 0);
        surface.Input.IntakePointer(0x202, p, 0);
        surface.Input.Drain();
        Assert.Equal("0", PollLeft(input, 4));
        hud.Covers = false;
        surface.Input.IntakePointer(0x201, p, 0);
        surface.Input.IntakePointer(0x202, p, 0);
        surface.Input.Drain();
        Assert.Equal("2", PollLeft(input, 5));
        Assert.Equal("0", PollLeft(input, 6));
    }

    private static SessionInputAuthority Game()
    {
        var input = new SessionInputAuthority();
        input.SetForeground(true);
        input.SetBusinessEligible(true, "fixture_ready");
        input.Connect(1);
        Assert.True(input.TryTakeOutput(out _));
        Assert.True(input.Receive(1, $"I1|Capability|{input.CurrentSessionId}|1|15|1|64"));
        Assert.True(input.TryTakeOutput(out _));
        Assert.True(input.IsGameKeyboardAdmitted);
        return input;
    }

    private static string Request(SessionInputAuthority input, int request, int scope = 1, int? epoch = null) =>
        $"I1|WorldAimRequest|{input.CurrentSessionId}|1|{epoch ?? input.CurrentKeyboardEpoch}|{request}|{scope}";

    private static string[] Reply(SessionInputAuthority input, int length = 13)
    {
        Assert.True(input.TryTakeOutput(out var output));
        var fields = output.Payload.Split('|');
        Assert.Equal(length, fields.Length);
        Assert.Equal("WorldAim", fields[1]);
        return fields;
    }

    private static string PollBoth(SessionInputAuthority input, int request, int scope = 1)
    {
        Assert.True(input.Receive(1, Request(input, request, scope) + "|LR1"));
        return string.Join("/", Reply(input, 16)[13..]);
    }

    [Theory]
    [InlineData(0x201, 0x202, 1, "1/0/2")]
    [InlineData(0x204, 0x205, 2, "0/1/2")]
    public void NeutralAdmissionAfterUserReturnAcceptsNextClickBeforeAnyMove(int down, int up, int bit, string held)
    {
        var input = Game();
        using var source = new Form { ClientSize = new Size(1024, 576) };
        var sink = new AimSink();
        int physical = 0;
        using var world = new WorldCompositionSurface(() => source.Handle, sink, physicalButtons: () => physical);
        world.ClientSize = source.ClientSize;
        world.Input.BindPassiveInput(input, () => true);
        world.Show();
        var p = world.PointToScreen(new Point(400, 240));

        physical = 1;
        input.ObserveSourceLost("user_return_gesture");
        input.SetBusinessEligible(false, "user_return_gesture");
        world.Input.FlushMove(); // The compositor sees the revoked grant while the return Down is held.
        R1UiAdapterTests.SettleGameCancel(input);

        // The return Up bypasses the world. Until Windows reports all-up, a
        // concurrent right Down must stay behind the physical release barrier.
        world.Input.ObserveNeutralAdmission();
        physical = 3;
        world.Input.IntakePointer(0x204, p, 0);
        world.Input.Drain();
        Assert.True(world.Input.IsDragging); // Only the barrier tracks this Down while R1 is revoked.
        Assert.Equal(0, sink.Sends);
        physical = 1;
        world.Input.IntakePointer(0x205, p, 0);

        physical = 0;
        input.SetBusinessEligible(true, "fixture_ready");
        input.SetForeground(true, static _ => false);
        Assert.True(input.IsGameKeyboardAdmitted);
        world.Input.ObserveNeutralAdmission();
        Assert.Equal("0/0/0", PollBoth(input, 1));

        // No render tick or pointer motion between re-admission and the next click.
        physical = bit;
        world.Input.IntakePointer(down, p, 0);
        world.Input.Drain();
        Assert.Equal(1, sink.Sends);
        Assert.Equal(held, PollBoth(input, 2));
        physical = 0;
        world.Input.IntakePointer(up, p, 0);
        world.Input.Drain();
        Assert.Equal(2, sink.Sends);
        Assert.Equal("0/0/2", PollBoth(input, 3));
        Assert.Equal(1, input.LastGestureId);
        Assert.Equal(0, sink.RightEdges);
        Assert.Equal(0, sink.RightFlags);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void BothButtonsKeepIndependentGesturesAndDoNotLeakFlashContextMenu(bool rightFirst)
    {
        var input = Game();
        string keys = input.AdmittedHex;
        using var source = new Form { ClientSize = new Size(1024, 576) };
        var sink = new AimSink();
        using var surface = new WorldCompositionSurface(() => source.Handle, sink, physicalButtons: () => 0);
        surface.ClientSize = new Size(1024, 576);
        surface.Input.BindPassiveInput(input, () => true);
        surface.Show();
        var p = surface.PointToScreen(new Point(400, 240));
        int request = 0;
        void Check(int message, string expected) {
            surface.Input.IntakePointer(message, p, 0);
            surface.Input.Drain();
            Assert.Equal(expected, PollBoth(input, ++request));
        }
        Assert.Equal("0/0/0", PollBoth(input, ++request));
        Check(rightFirst ? 0x204 : 0x201, rightFirst ? "0/1/2" : "1/0/2");
        Check(rightFirst ? 0x201 : 0x204, "1/1/2");
        Check(0x200, "1/1/2");
        Check(rightFirst ? 0x205 : 0x202, rightFirst ? "1/0/2" : "0/1/2");
        Check(rightFirst ? 0x202 : 0x205, "0/0/2");
        Assert.Equal(0, sink.RightEdges);
        Assert.Equal(0, sink.RightFlags);
        input.ConfigureWorldAim("left", "fire", true);
        Check(0x201, "1/0/1");
        Check(0x202, "0/0/1");
        Check(0x204, "0/0/0");
        Check(0x205, "0/0/0");
        Assert.Equal(2, sink.RightEdges);
        Assert.Equal(keys, input.AdmittedHex);
    }

    [Theory]
    [InlineData(0x201, 0x202, 1, "1/0/2")]
    [InlineData(0x204, 0x205, 2, "0/1/2")]
    public void ReleaseBetweenPollAndWriterPreservesExactlyOnePress(int down, int up, int bit, string value)
    {
        var input = Game();
        var p = new Point(5100, 6100);
        Assert.Equal("0/0/0", PollBoth(input, 1));
        input.ObserveWorldAimPacket(p, down, bit, 1);
        Assert.True(input.Receive(1, Request(input, 2) + "|LR1"));
        input.ObserveWorldAimPacket(p, up, 0, 1);
        Assert.Equal(value, string.Join("/", Reply(input, 16)[13..]));
        Assert.Equal("0/0/2", PollBoth(input, 3));
        Assert.False(input.TryTakeOutput(out _));

        // A true revocation still cancels an unsent press, even after Up.
        input.ObserveWorldAimPacket(p, down, bit, 2);
        Assert.True(input.Receive(1, Request(input, 4) + "|LR1"));
        input.ObserveWorldAimPacket(p, up, 0, 2);
        input.InvalidateWorldAim();
        Assert.Equal("0", Reply(input, 16)[10]);
        Assert.Equal("0/0/0", PollBoth(input, 5));
    }

    [Fact]
    public void IdleReplacesPendingAimAndRepeatedCompositorRefreshCannotRearm()
    {
        var input=Game();
        var p=new Point(130,240);
        input.ObserveCursorPosition(p);
        PollBoth(input,1);
        input.ObserveWorldAimPacket(p,0x200,0,0);
        Assert.True(input.Receive(1, Request(input,2)+"|LR1"));
        Assert.True(input.TryIdleWorldAim());
        Assert.Equal("0",Reply(input,16)[10]);
        Assert.True(input.WantsWorldAimRight);
        input.ObserveCursorPosition(p);
        input.ObserveWorldAimPacket(new Point(420,230),0x200,0,0);
        Assert.Equal("0/0/0",PollBoth(input,3));
        input.ObserveCursorPosition(new Point(131,240));
        input.ObserveWorldAimPacket(p,0x200,0,0);
        Assert.Equal("0/0/2",PollBoth(input,4));
    }

    [Theory]
    [InlineData(0x201,0x202,1,"1/0/2","2/0/2")]
    [InlineData(0x204,0x205,2,"0/1/2","0/2/2")]
    public void FirstStationaryClickWakesAndAdmittedHoldDefersIdle(int down,int up,int bit,string held,string tap)
    {
        var input=Game();
        var p=new Point(1000,2000);
        PollBoth(input,1);
        Assert.True(input.TryIdleWorldAim());
        input.ObserveWorldAimPacket(p,down,bit,3);
        Assert.False(input.TryIdleWorldAim());
        Assert.Equal(held,PollBoth(input,2));
        input.ObserveWorldAimPacket(p,0x200,bit,3);
        Assert.False(input.TryIdleWorldAim());
        Assert.Equal(held,PollBoth(input,3));
        input.ObserveWorldAimPacket(p,up,0,3);
        Assert.True(input.TryIdleWorldAim());
        Assert.Equal("0/0/0",PollBoth(input,4));
        input.ObserveWorldAimPacket(p,down,bit,4);
        input.ObserveWorldAimPacket(p,up,0,4);
        Assert.False(input.TryIdleWorldAim());
        Assert.Equal(tap,PollBoth(input,5));
        Assert.Equal("0/0/2",PollBoth(input,6));
    }

    [Fact]
    public void RegularReleaseCannotEraseADeliveredPressInTheSameFlashFrame()
    {
        var input=Game();
        var p=new Point(700,900);
        PollBoth(input, 1);
        input.ObserveWorldAimPacket(p, 0x201, 1, 1);
        Assert.Equal("1/0/2", PollBoth(input, 2));
        input.ObserveWorldAimPacket(p, 0x202, 0, 1);
        Assert.False(input.TryTakeOutput(out _));
        Assert.Equal("0/0/2", PollBoth(input, 3));
        input.ObserveWorldAimPacket(p, 0x200, 1, 1);
        Assert.Equal("0/0/0", PollBoth(input, 4));
    }

    [Fact]
    public void RightTapCanOverlapHeldLeftAndSettingsAndScopeRequireNewPress()
    {
        var input = Game();
        var p = new Point(5000, 6000);
        Assert.False(input.Receive(1, Request(input, 1) + "|LR2"));
        Assert.Equal("0/0/0", PollBoth(input, 1));
        input.ObserveWorldAimPacket(p, 0x201, 1, 1);
        input.ObserveWorldAimPacket(p, 0x204, 3, 1);
        input.ObserveWorldAimPacket(p, 0x205, 1, 1);
        input.ObserveWorldAimPacket(new Point(10, 20), 0x200, 1, 1);
        Assert.True(input.Receive(1, Request(input, 2) + "|LR1"));
        Assert.Equal("5000/6000/1/2/2", string.Join("/", Reply(input,16)[11..]));
        Assert.Equal("1/0/2", PollBoth(input, 3));
        input.ConfigureWorldAim("both", "off", true);
        input.ObserveWorldAimPacket(p, 0x200, 1, 1);
        Assert.Equal("0/0/0", PollBoth(input, 4));
        input.ObserveWorldAimPacket(p, 0x204, 2, 2);
        Assert.Equal("1/0/0", PollBoth(input, 5));
        input.ObserveWorldAimPacket(p, 0x201, 3, 2);
        input.ObserveWorldAimPacket(p, 0x202, 2, 2);
        Assert.Equal("1/2/0", PollBoth(input, 6));
        Assert.Equal("0/0/0", PollBoth(input, 7, 2));
        input.ObserveWorldAimPacket(p, 0x200, 2, 2);
        Assert.Equal("0/0/0", PollBoth(input, 8, 2));
        input.ConfigureWorldAim("off", "aim", false);
        input.ObserveWorldAimPacket(p, 0x200, 0, 0);
        Assert.Equal("0/0/0", PollBoth(input, 9, 2));
        Assert.False(input.WantsWorldAimSample);
        Assert.False(input.WantsWorldAimRight);
    }

    [Theory]
    [InlineData("hud")]
    [InlineData("geometry")]
    [InlineData("blur")]
    [InlineData("other")]
    public void RevocationDropsBothButtonsAndCannotResumeOnDrag(string cause)
    {
        var input = Game();
        var p = new Point(5000, 6000);
        PollBoth(input, 1);
        input.ObserveWorldAimPacket(p, 0x204, 2, 8);
        input.ObserveWorldAimPacket(p, 0x201, 3, 8);
        Assert.Equal("1/1/2", PollBoth(input, 2));
        if (cause == "geometry") input.ChangeWorldGeometry();
        else if (cause == "blur") { input.SetForeground(false); Assert.False(input.WantsWorldAimRight); return; }
        else if (cause == "other") input.ObserveWorldAimPacket(p, 0x200, 19, 8);
        else input.InvalidateWorldAim();
        input.ObserveWorldAimPacket(p, 0x200, 3, 8);
        Assert.Equal("0/0/0", PollBoth(input, 3));
    }

    private static string PollLeft(SessionInputAuthority input, int request, int scope = 1)
    {
        Assert.True(input.Receive(1, Request(input, request, scope) + "|L1"));
        return Reply(input, 14)[13];
    }

    [Fact]
    public void LeftNeedsOwnPostedDownAndFreshScopeAndNeverChangesKeyboard()
    {
        var input = Game();
        string keys = input.AdmittedHex;
        var p = new Point(11111, 22222);
        Assert.Equal("0", PollLeft(input, 1));
        input.ObserveWorldAimPacket(p, 0x200, 1, 5);
        Assert.Equal("0", PollLeft(input, 2));
        input.ObserveWorldAimPacket(p, 0x201, 1, 5);
        Assert.Equal("1", PollLeft(input, 3));
        input.ObserveWorldAimPacket(p, 0x200, 1, 5);
        Assert.Equal("1", PollLeft(input, 4));
        input.ObserveWorldAimPacket(p, 0x202, 0, 5);
        Assert.Equal("0", Reply(input, 14)[10]);
        Assert.Equal("0", PollLeft(input, 5));
        input.ObserveWorldAimPacket(p, 0x201, 1, 6);
        Assert.Equal("0", PollLeft(input, 6, 2));
        input.ObserveWorldAimPacket(p, 0x200, 1, 6);
        Assert.Equal("0", PollLeft(input, 7, 2));
        Assert.Equal(keys, input.AdmittedHex);
    }

    [Fact]
    public void LeftTapIsOneSampleAndHudCancelOrMixedDragCannotRearm()
    {
        var input = Game();
        var p = new Point(900, 700);
        Assert.Equal("0", PollLeft(input, 1));
        input.ObserveWorldAimPacket(p, 0x201, 1, 1);
        input.ObserveWorldAimPacket(p, 0x202, 0, 1);
        Assert.Equal("2", PollLeft(input, 2));
        Assert.Equal("0", PollLeft(input, 3));
        input.ObserveWorldAimPacket(p, 0x201, 1, 2);
        input.InvalidateWorldAim();
        input.ObserveWorldAimPacket(p, 0x200, 1, 2);
        Assert.Equal("0", PollLeft(input, 4));
        input.ObserveWorldAimPacket(p, 0x201, 1, 3);
        input.ObserveWorldAimPacket(p, 0x200, 3, 3);
        Assert.Equal("0", PollLeft(input, 5));
        input.ObserveWorldAimPacket(p, 0x201, 1, 4);
        input.ChangeWorldGeometry();
        Assert.Equal("0", PollLeft(input, 6));
        Assert.True(input.Receive(1, Request(input, 7)));
        Assert.Equal("0", Reply(input)[10]);
    }

    private static void Arm(SessionInputAuthority input)
    {
        Assert.True(input.Receive(1, Request(input, 1)));
        Assert.Equal("0", Reply(input)[10]);
    }

    [Fact]
    public void DefaultPeerGetsNoAimPacketAndSampleCannotCreateFire()
    {
        var input = Game();
        string bitmap = input.AdmittedHex;
        input.ObserveWorldAim(new Point(100 * 256, 200 * 256));
        Assert.False(input.TryTakeOutput(out _));
        Assert.False(input.WantsWorldAimSample);
        Assert.True(input.Receive(1, Request(input, 1)));
        Assert.Equal("0", Reply(input)[10]); // New consumer requires fresh hover.
        input.ObserveWorldAim(new Point(100 * 256, 200 * 256));
        Assert.True(input.Receive(1, Request(input, 2)));
        var reply = Reply(input);
        Assert.Equal("1", reply[10]);
        Assert.Equal("25600", reply[11]);
        Assert.Equal("51200", reply[12]);
        Assert.Equal(bitmap, input.AdmittedHex);
        Assert.True(input.IsGameKeyboardAdmitted);
        Assert.Equal(0, input.LastGestureId);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void GeometryAndHudLeaveReplaceQueuedPositiveAndStayInvalid(bool geometry)
    {
        var input = Game();
        Arm(input);
        input.ObserveWorldAim(new Point(1234, 2345));
        Assert.True(input.Receive(1, Request(input, 2)));
        if (geometry) input.ChangeWorldGeometry();
        else input.InvalidateWorldAim();
        input.InvalidateWorldAim(); // Idempotent invalidation cannot erase its pending wire.
        var reply = Reply(input);
        Assert.Equal("0", reply[10]);
        Assert.Equal("0", reply[11]);
        Assert.Equal("0", reply[12]);
        Assert.Equal(input.CurrentGeometryVersion.ToString(), reply[9]);
        Assert.True(input.Receive(1, Request(input, 3)));
        Assert.Equal("0", Reply(input)[10]);
    }

    [Fact]
    public void RevokeDropsPositiveBeforeCancelAndRefusesLateRequest()
    {
        var input = Game();
        Arm(input);
        input.ObserveWorldAim(new Point(500, 600));
        Assert.True(input.Receive(1, Request(input, 2)));
        input.SetForeground(false);
        Assert.True(input.TryTakeOutput(out var cancel));
        Assert.Contains("|Cancel|", cancel.Payload);
        Assert.False(input.TryTakeOutput(out _));
        Assert.False(input.Receive(1, Request(input, 3)));
        Assert.False(input.WantsWorldAimSample);
    }

    [Fact]
    public void ScopeConnectionEpochAndMonotonicRequestFenceReplies()
    {
        var input = Game();
        Arm(input);
        input.ObserveWorldAim(new Point(100, 200));
        Assert.False(input.Receive(2, Request(input, 2)));
        Assert.False(input.Receive(1, Request(input, 2, epoch: 2)));
        Assert.False(input.Receive(1, Request(input, 1)));
        Assert.False(input.Receive(1, Request(input, 2) + "|extra"));
        Assert.True(input.Receive(1, Request(input, 2, scope: 2)));
        Assert.Equal("0", Reply(input)[10]);
        Assert.False(input.Receive(1, Request(input, 3, scope: 1)));
        Assert.True(input.IsGameKeyboardAdmitted);
        Assert.Equal(0, input.AppliedCancelCount);
    }

    [Fact]
    public void OptionalOutputCoalescesAndStalledSamplingExpires()
    {
        var input = Game();
        Arm(input);
        input.ObserveWorldAim(new Point(400, 500));
        for (int i = 2; i < 100; i++) Assert.True(input.Receive(1, Request(input, i)));
        Assert.Equal("99", Reply(input)[5]);
        Assert.False(input.TryTakeOutput(out _));
        typeof(SessionInputAuthority).GetField("_worldAimObservedAt", BindingFlags.Instance | BindingFlags.NonPublic)!
            .SetValue(input, Environment.TickCount64 - 1000);
        Assert.True(input.Receive(1, Request(input, 100)));
        Assert.Equal("0", Reply(input)[10]);
        Assert.Equal(0, input.PendingData);
    }

    [Fact]
    public void StationaryRefreshCannotDisplaceAnotherNativeCapture()
    {
        var input = Game();
        using var source = new Form();
        var sink = new AimSink();
        using var surface = new WorldCompositionSurface(() => source.Handle, sink,
            physicalButtons: () => 0, captureWindow: () => source.Handle);
        surface.Input.BindPassiveInput(input, () => true);
        surface.Show();
        Arm(input);
        input.ObserveWorldAim(new Point(500, 600));
        Assert.True(input.Receive(1, Request(input, 2)));
        surface.Input.RefreshPointer();
        Assert.Equal("0", Reply(input)[10]);
        Assert.Equal(0, sink.Sends);
        Assert.True(input.IsGameKeyboardAdmitted);
    }

    [Fact]
    public void QueuedWorldHoverCannotReviveAimAfterHudTookOwnership()
    {
        var input = Game();
        using var source = new Form { ClientSize = new Size(1024, 576) };
        var sink = new AimSink();
        using var surface = new WorldCompositionSurface(() => source.Handle, sink, physicalButtons: () => 0);
        surface.ClientSize = new Size(1024, 576);
        surface.Input.BindPassiveInput(input, () => true);
        surface.Show();
        Arm(input);
        surface.Input.IntakePointer(0x200, surface.PointToScreen(new Point(200, 200)), 0);
        var flags = BindingFlags.NonPublic | BindingFlags.Instance;
        typeof(WorldPointerSession).GetMethod("LeaveFlashForHud", flags)!.Invoke(surface.Input, null);
        var queue = (PointerQueue)typeof(WorldPointerSession).GetField("_queue", flags)!.GetValue(surface.Input)!;
        Assert.True(queue.TryDequeue(out var queuedHover));
        Assert.Equal(0x200, queuedHover.Message);
        // Observe between the queued old Move and the queued Leave, exactly where
        // the socket writer/request can interleave with UI-thread delivery.
        typeof(WorldPointerSession).GetMethod("Deliver", flags)!.Invoke(surface.Input, new object[] { queuedHover });
        Assert.Equal(1, sink.Sends); // Existing native pointer ordering is preserved.
        Assert.True(input.Receive(1, Request(input, 2)));
        Assert.Equal("0", Reply(input)[10]);
    }

    [Theory]
    [InlineData(1024, 576, 512, 288)]
    [InlineData(1600, 900, 800, 450)]
    [InlineData(1200, 900, 600, 450)]
    public void StageProjectionPreservesCenterAcrossScaleAndLetterbox(int width, int height, int x, int y)
    {
        Assert.True(WorldPointerMapper.TryMapStage(new Point(x, y), new Size(width, height), out var stage));
        Assert.Equal(new Point(512 * 256, 288 * 256), stage);
    }

    [Fact]
    public void StageProjectionRefusesBarsOutsideAndInvalidSize()
    {
        Assert.False(WorldPointerMapper.TryMapStage(new Point(500, 20), new Size(1200, 900), out _));
        Assert.False(WorldPointerMapper.TryMapStage(new Point(-1, 100), new Size(1024, 576), out _));
        Assert.False(WorldPointerMapper.TryMapStage(new Point(1024, 100), new Size(1024, 576), out _));
        Assert.False(WorldPointerMapper.TryMapStage(Point.Empty, Size.Empty, out _));
    }
}
