using CF7Launcher.Guardian.InputOwnership;
using Xunit;

namespace CF7Launcher.Tests.Guardian;

public sealed class PhysicalReturnGestureTests
{
    private const int LeftDown = 0x201, LeftUp = 0x202, LeftDouble = 0x203;
    private const int RightDown = 0x204, RightUp = 0x205;

    [Fact]
    public void FirstReturnClickOnlyReachesItsWindowAndSpendsOneActivation()
    {
        var gate = new PhysicalReturnGesture();
        Assert.Equal(ReturnPointerRoute.PassToWindow,
            gate.Observe(LeftDown, 0, 0, 100, returnHit: true, mayBegin: true));
        Assert.True(gate.BlocksInput);
        Assert.True(gate.TakeActivation(LeftDown, 101, 100));
        Assert.False(gate.TakeActivation(LeftDown, 102, 100));
        Assert.True(gate.BlocksInput);
        Assert.Equal(ReturnPointerRoute.PassToWindow,
            gate.Observe(LeftUp, 0, 0, 103, returnHit: true, mayBegin: false));
        Assert.False(gate.BlocksInput);
        Assert.False(gate.HasActivation);
        gate.ObserveOsButtons(0);
        Assert.Equal(ReturnPointerRoute.Normal,
            gate.Observe(LeftDown, 0, 0, 104, returnHit: true, mayBegin: false));
        Assert.Equal(ReturnPointerRoute.Normal,
            gate.Observe(LeftUp, 0, 0, 105, returnHit: true, mayBegin: false));
    }

    [Theory]
    [InlineData(1u)]
    [InlineData(2u)]
    [InlineData(3u)]
    public void InjectedDownCannotCreateReturnReceipt(uint flags)
    {
        var gate = new PhysicalReturnGesture();
        Assert.Equal(ReturnPointerRoute.Normal,
            gate.Observe(LeftDown, 0, flags, 100, true, true));
        Assert.False(gate.BlocksInput);
        Assert.False(gate.HasActivation);
        Assert.False(gate.TakeActivation(LeftDown, 101, 100));
    }

    [Theory]
    [InlineData(1u)]
    [InlineData(2u)]
    public void InjectedUpDoesNotReleasePhysicalBarrier(uint flags)
    {
        var gate = ArmedLeft();
        Assert.Equal(ReturnPointerRoute.Consume,
            gate.Observe(LeftUp, 0, flags, 101, false, false));
        Assert.True(gate.BlocksInput);
        Assert.Equal(ReturnPointerRoute.PassToWindow,
            gate.Observe(LeftUp, 0, 0, 102, false, false));
        Assert.False(gate.BlocksInput);
    }

    [Fact]
    public void ForeignDownAndItsUpRemainOwnedByTheExternalWindow()
    {
        var gate = ArmedLeft();
        Assert.Equal(ReturnPointerRoute.PassToWindow,
            gate.Observe(RightDown, 0, 0, 101, false, false));
        Assert.False(gate.HasActivation);
        Assert.Equal(ReturnPointerRoute.PassToWindow,
            gate.Observe(RightUp, 0, 0, 102, false, false));
        Assert.True(gate.BlocksInput);
        Assert.Equal(ReturnPointerRoute.PassToWindow,
            gate.Observe(LeftUp, 0, 0, 103, false, false));
        Assert.False(gate.BlocksInput);
    }

    [Fact]
    public void ReturnSurfaceChordWaitsForEveryOwnedReleaseAndCannotActivateTwice()
    {
        var gate = ArmedLeft();
        Assert.Equal(ReturnPointerRoute.Consume,
            gate.Observe(RightDown, 0, 0, 101, true, false));
        Assert.False(gate.TakeActivation(LeftDown, 102, 100));
        Assert.Equal(ReturnPointerRoute.PassToWindow,
            gate.Observe(LeftUp, 0, 0, 103, false, false));
        Assert.True(gate.BlocksInput);
        Assert.Equal(ReturnPointerRoute.Consume,
            gate.Observe(RightUp, 0, 0, 104, false, false));
        Assert.False(gate.BlocksInput);
    }

    [Theory]
    [InlineData(0x201, 0u, 0x202)]
    [InlineData(0x204, 0u, 0x205)]
    [InlineData(0x207, 0u, 0x208)]
    [InlineData(0x20B, 0x10000u, 0x20C)]
    [InlineData(0x20B, 0x20000u, 0x20C)]
    public void UnscopedPhysicalButtonNeverStartsOrConsumesAGesture(int down, uint data, int up)
    {
        var gate = new PhysicalReturnGesture();
        Assert.Equal(ReturnPointerRoute.Normal, gate.Observe(down, data, 0, 100, false, true));
        Assert.Equal(ReturnPointerRoute.Normal, gate.Observe(up, data, 0, 101, false, true));
        Assert.False(gate.BlocksInput);
        Assert.False(gate.TakeActivation(down, 101, 100));
    }

    [Fact]
    public void ScopedButIneligibleDownDoesNotAddAnExtraForegroundClickPenalty()
    {
        var gate = new PhysicalReturnGesture();
        Assert.Equal(ReturnPointerRoute.Normal, gate.Observe(LeftDown, 0, 0, 100, true, false));
        Assert.Equal(ReturnPointerRoute.Normal, gate.Observe(LeftUp, 0, 0, 101, true, false));
        Assert.False(gate.BlocksInput);
    }

    [Theory]
    [InlineData(0, true)]
    [InlineData(500, true)]
    [InlineData(501, false)]
    [InlineData(-1, false)]
    public void ActivationReceiptHasBoundedAgeWithoutSynthesizingARelease(int age, bool accepted)
    {
        var gate = ArmedLeft();
        Assert.Equal(accepted, gate.TakeActivation(LeftDown, unchecked((uint)(100 + age)), 100));
        Assert.False(gate.HasActivation);
        Assert.True(gate.BlocksInput);
        Assert.Equal(ReturnPointerRoute.PassToWindow, gate.Observe(LeftUp, 0, 0, 2000, false, false));
        Assert.False(gate.BlocksInput);
    }

    [Fact]
    public void ActivationReceiptAgeRemainsCorrectAcrossNativeTimestampRollover()
    {
        var gate = new PhysicalReturnGesture();
        uint start = uint.MaxValue - 99;
        gate.Observe(LeftDown, 0, 0, start, true, true);
        Assert.True(gate.TakeActivation(LeftDown, unchecked(start + 100), start));
        Assert.Equal(ReturnPointerRoute.PassToWindow,
            gate.Observe(LeftUp, 0, 0, unchecked(start + 101), false, false));
        Assert.False(gate.BlocksInput);
    }

    [Fact]
    public void WrongQueuedTimestampRejectsAndSpendsReceipt()
    {
        var gate = ArmedLeft();
        Assert.False(gate.TakeActivation(LeftDown, 101, 99));
        Assert.False(gate.TakeActivation(LeftDown, 102, 100));
        Assert.True(gate.BlocksInput);
    }

    [Fact]
    public void SentMouseActivateDoesNotPretendGetMessageTimeIsItsQueuedTime()
    {
        var gate = ArmedLeft();
        Assert.True(gate.TakeActivation(LeftDown, 101, queuedTime: null));
        Assert.False(gate.TakeActivation(LeftDown, 101, 100));
    }

    [Theory]
    [InlineData(0x201, 0x203, 0u)]
    [InlineData(0x204, 0x206, 0u)]
    [InlineData(0x207, 0x209, 0u)]
    [InlineData(0x20B, 0x20D, 0x10000u)]
    public void NativeDoubleClickMessageCanSpendOnlyItsMatchingPhysicalDownFamily(
        int physicalDown, int doubleClick, uint data)
    {
        var gate = new PhysicalReturnGesture();
        gate.Observe(physicalDown, data, 0, 100, true, true);
        Assert.True(gate.TakeActivation(doubleClick, 101, 100));
        Assert.False(gate.TakeActivation(physicalDown, 102, 100));
    }

    [Fact]
    public void DifferentButtonFamilyCannotSpendTheReceipt()
    {
        var gate = ArmedLeft();
        Assert.False(gate.TakeActivation(RightDown, 101, 100));
    }

    [Fact]
    public void PhysicalUpBeforeQueuedWindowDownCannotReactivateFromTheLateMessage()
    {
        var gate = ArmedLeft();
        Assert.Equal(ReturnPointerRoute.PassToWindow, gate.Observe(LeftUp, 0, 0, 101, true, false));
        Assert.False(gate.BlocksInput);
        Assert.False(gate.TakeActivation(LeftDown, 102, 100));
        Assert.False(gate.TakeActivation(LeftDouble, 102, null));
    }

    [Fact]
    public void InvalidatingSessionOrSurfaceKeepsReleaseFenceButCannotActivate()
    {
        var gate = ArmedLeft();
        gate.InvalidateActivation();
        Assert.True(gate.BlocksInput);
        Assert.False(gate.TakeActivation(LeftDown, 101, 100));
        Assert.Equal(ReturnPointerRoute.PassToWindow, gate.Observe(LeftUp, 0, 0, 102, false, false));
        Assert.False(gate.BlocksInput);
    }

    [Fact]
    public void XButtonsHaveIndependentReleaseOwnership()
    {
        var gate = new PhysicalReturnGesture();
        gate.Observe(0x20B, 0x10000, 0, 100, true, true);
        Assert.Equal(ReturnPointerRoute.PassToWindow, gate.Observe(0x20C, 0x20000, 0, 101, false, false));
        Assert.True(gate.BlocksInput);
        Assert.Equal(ReturnPointerRoute.PassToWindow, gate.Observe(0x20C, 0x10000, 0, 102, false, false));
        Assert.False(gate.BlocksInput);
    }

    [Fact]
    public void MotionPassesToOsAndOnlyScopedWheelIsSuppressedDuringReturn()
    {
        var gate = ArmedLeft();
        Assert.Equal(ReturnPointerRoute.PassToWindow, gate.Observe(0x200, 0, 0, 101, true, false));
        Assert.Equal(ReturnPointerRoute.PassToWindow, gate.Observe(0x20A, 0, 0, 102, false, false));
        Assert.Equal(ReturnPointerRoute.Consume, gate.Observe(0x20A, 0, 0, 103, true, false));
        Assert.Equal(ReturnPointerRoute.Consume, gate.Observe(0x20E, 0, 0, 104, true, false));
    }

    [Theory]
    [InlineData(0x201, 0u, 0x202, 1)]
    [InlineData(0x204, 0u, 0x205, 2)]
    [InlineData(0x207, 0u, 0x208, 16)]
    [InlineData(0x20B, 0x10000u, 0x20C, 32)]
    [InlineData(0x20B, 0x20000u, 0x20C, 64)]
    public void TransportModel_FirstReturnPairLeavesOsButtonStateReleased(int down, uint data, int up, int button)
    {
        var gate = new PhysicalReturnGesture();
        var os = new OsMouseState();
        os.Apply(gate.Observe(down, data, 0, 100, true, true), button, pressed: true);
        Assert.Equal(button, os.Buttons);
        Assert.True(gate.TakeActivation(down, 101, 100));
        os.Apply(gate.Observe(up, data, 0, 102, false, false), button, pressed: false);
        Assert.Equal(0, os.Buttons);
        Assert.False(gate.BlocksInput);
        Assert.Equal(button, gate.PendingOsReleaseButtons);
        gate.ObserveOsButtons(os.Buttons);
        Assert.Equal(0, gate.PendingOsReleaseButtons);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void TransportModel_ConsumedChordDoesNotAlterOsStateInEitherReleaseOrder(bool originalFirst)
    {
        var gate = new PhysicalReturnGesture();
        var os = new OsMouseState();
        os.Apply(gate.Observe(LeftDown, 0, 0, 100, true, true), 1, true);
        os.Apply(gate.Observe(RightDown, 0, 0, 101, true, false), 2, true);
        Assert.Equal(1, os.Buttons);
        if (originalFirst)
        {
            os.Apply(gate.Observe(LeftUp, 0, 0, 102, false, false), 1, false);
            Assert.Equal(0, os.Buttons);
            Assert.True(gate.BlocksInput);
            os.Apply(gate.Observe(RightUp, 0, 0, 103, false, false), 2, false);
        }
        else
        {
            os.Apply(gate.Observe(RightUp, 0, 0, 102, false, false), 2, false);
            Assert.Equal(1, os.Buttons);
            Assert.True(gate.BlocksInput);
            os.Apply(gate.Observe(LeftUp, 0, 0, 103, false, false), 1, false);
        }
        Assert.Equal(0, os.Buttons);
        Assert.False(gate.BlocksInput);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void TransportModel_ForeignPairRetainsItsOwnOsStateInEitherReleaseOrder(bool originalFirst)
    {
        var gate = new PhysicalReturnGesture();
        var os = new OsMouseState();
        os.Apply(gate.Observe(LeftDown, 0, 0, 100, true, true), 1, true);
        os.Apply(gate.Observe(RightDown, 0, 0, 101, false, false), 2, true);
        Assert.Equal(3, os.Buttons);
        if (originalFirst)
        {
            os.Apply(gate.Observe(LeftUp, 0, 0, 102, false, false), 1, false);
            Assert.Equal(2, os.Buttons);
            os.Apply(gate.Observe(RightUp, 0, 0, 103, false, false), 2, false);
        }
        else
        {
            os.Apply(gate.Observe(RightUp, 0, 0, 102, false, false), 2, false);
            Assert.Equal(1, os.Buttons);
            os.Apply(gate.Observe(LeftUp, 0, 0, 103, false, false), 1, false);
        }
        Assert.Equal(0, os.Buttons);
        Assert.False(gate.BlocksInput);
    }

    [Theory]
    [InlineData(1u)]
    [InlineData(2u)]
    public void TransportModel_InjectedReleaseCannotChangeOwnedPhysicalOrOsState(uint flags)
    {
        var gate = new PhysicalReturnGesture();
        var os = new OsMouseState();
        os.Apply(gate.Observe(LeftDown, 0, 0, 100, true, true), 1, true);
        os.Apply(gate.Observe(LeftUp, 0, flags, 101, false, false), 1, false);
        Assert.Equal(1, os.Buttons);
        Assert.True(gate.BlocksInput);
        os.Apply(gate.Observe(LeftUp, 0, 0, 102, false, false), 1, false);
        Assert.Equal(0, os.Buttons);
        Assert.False(gate.BlocksInput);
    }

    [Fact]
    public void EmptyOsSnapshotCannotManufactureAPhysicalRelease()
    {
        var gate = ArmedLeft();
        gate.ObserveOsButtons(0);
        Assert.True(gate.BlocksInput);
        Assert.Equal(0, gate.PendingOsReleaseButtons);
        Assert.True(gate.HasActivation);
        Assert.Equal(ReturnPointerRoute.Consume,
            gate.Observe(LeftUp, 0, 1, 101, false, false));
        gate.ObserveOsButtons(0);
        Assert.True(gate.BlocksInput);
        Assert.Equal(0, gate.PendingOsReleaseButtons);
    }

    [Fact]
    public void TransportModel_ReleaseReceiptWaitsForOsAcknowledgementBeforeRetry()
    {
        var gate = new PhysicalReturnGesture();
        var os = new OsMouseState();
        os.Apply(gate.Observe(LeftDown, 0, 0, 100, true, true), 1, true);
        var release = gate.Observe(LeftUp, 0, 0, 101, false, false);
        Assert.False(gate.BlocksInput);
        Assert.Equal(1, gate.PendingOsReleaseButtons);

        // A UI continuation may run before the OS processes the admitted Up.
        // Its stale snapshot must not permit a new grant or activation receipt.
        gate.ObserveOsButtons(os.Buttons);
        Assert.Equal(1, gate.PendingOsReleaseButtons);
        Assert.Equal(ReturnPointerRoute.PassToWindow,
            gate.Observe(RightDown, 0, 0, 102, true, true));
        Assert.False(gate.BlocksInput);
        Assert.False(gate.HasActivation);
        Assert.Equal(ReturnPointerRoute.PassToWindow,
            gate.Observe(RightUp, 0, 0, 103, true, true));
        Assert.Equal(1, gate.PendingOsReleaseButtons);

        os.Apply(release, 1, false);
        gate.ObserveOsButtons(os.Buttons);
        Assert.Equal(0, gate.PendingOsReleaseButtons);
        Assert.Equal(ReturnPointerRoute.PassToWindow,
            gate.Observe(LeftDown, 0, 0, 104, true, true));
        Assert.True(gate.BlocksInput);
        Assert.True(gate.TakeActivation(LeftDown, 105, 104));
    }

    [Fact]
    public void PendingReleaseConfirmationIgnoresUnrelatedHeldButtons()
    {
        var gate = ArmedLeft();
        gate.Observe(LeftUp, 0, 0, 101, false, false);
        Assert.Equal(1, gate.PendingOsReleaseButtons);
        gate.ObserveOsButtons(1 | 2 | 16 | 32 | 64);
        Assert.Equal(1, gate.PendingOsReleaseButtons);
        gate.ObserveOsButtons(2 | 16 | 32 | 64);
        Assert.Equal(0, gate.PendingOsReleaseButtons);
        Assert.False(gate.BlocksInput);
    }

    [Fact]
    public void ConsumedChordReleaseNeedsNoOsAcknowledgementAndCannotConfirmOriginalRelease()
    {
        var gate = ArmedLeft();
        gate.Observe(RightDown, 0, 0, 101, true, false);
        Assert.Equal(ReturnPointerRoute.PassToWindow,
            gate.Observe(LeftUp, 0, 0, 102, false, false));
        Assert.Equal(1, gate.PendingOsReleaseButtons);
        Assert.Equal(ReturnPointerRoute.Consume,
            gate.Observe(RightUp, 0, 0, 103, false, false));
        Assert.False(gate.BlocksInput);
        Assert.Equal(1, gate.PendingOsReleaseButtons);
        gate.ObserveOsButtons(1);
        Assert.Equal(1, gate.PendingOsReleaseButtons);
        gate.ObserveOsButtons(0);
        Assert.Equal(0, gate.PendingOsReleaseButtons);
    }

    // Independent transport oracle: Windows updates asynchronous input state after
    // the low-level hook chain admits an event. This is not a Windows execution.
    // In particular, eating the later window message does not undo that state.
    private sealed class OsMouseState
    {
        internal int Buttons { get; private set; }
        internal void Apply(ReturnPointerRoute route, int button, bool pressed)
        {
            if (route == ReturnPointerRoute.Consume) return;
            Buttons = pressed ? Buttons | button : Buttons & ~button;
        }
    }

    private static PhysicalReturnGesture ArmedLeft()
    {
        var gate = new PhysicalReturnGesture();
        Assert.Equal(ReturnPointerRoute.PassToWindow, gate.Observe(LeftDown, 0, 0, 100, true, true));
        return gate;
    }
}
