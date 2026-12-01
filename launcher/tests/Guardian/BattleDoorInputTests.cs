using System;
using System.Collections.Generic;
using System.Linq;
using CF7Launcher.Guardian.InputOwnership;
using Xunit;

namespace CF7Launcher.Tests.Guardian;

public sealed class BattleDoorInputTests
{
    private const int Left = 65, Right = 68, Up = 87, Down = 83, B = 75, LeftShift = 160, RightShift = 161;
    private const string Neutral = "0000000000000000000000000000000000000000000000000000000000000000";
    private static readonly int[] Keys = [Left, Right, Up, Down, 16];

    public static IEnumerable<object[]> LoadingCases()
    {
        yield return [Array.Empty<int>(), 130];
        yield return [new[] { -LeftShift }, 2];
        yield return [new[] { -Right }, 128];
        yield return [new[] { -Right, Right }, 130];
        yield return [new[] { -LeftShift, LeftShift }, 130];
        yield return [new[] { -LeftShift, RightShift }, 130];
        yield return [new[] { RightShift, -LeftShift }, 130];
        yield return [new[] { -Right, Left }, 129];
        yield return [new[] { -Right, -LeftShift, Right, LeftShift }, 130];
        yield return [new[] { Left }, 129];
        yield return [new[] { Left, -Left }, 130];
        yield return [new[] { Left, Right }, 129]; // autorepeat cannot take over the axis
        yield return [new[] { Up }, 134];
        yield return [new[] { Up, Down }, 138];
        yield return [new[] { Up, Down, -Down }, 134];
        yield return [new[] { -Right, -LeftShift, Up, -Up }, 0];
    }

    [Theory]
    [MemberData(nameof(LoadingCases))]
    public void CoverUsesTheLatestStillHeldMovementOnEachAxis(int[] changes, int expected)
    {
        var input = Start();
        var offer = Hold(input, Right, LeftShift, B);
        Begin(input, offer);
        foreach (int change in changes) Key(input, Math.Abs(change), change > 0);
        var grant = Reveal(input, 1, 11);
        Assert.Equal(expected, CarryMask(grant));
        Assert.Equal(Neutral, grant[8]);
        Assert.Equal("0", grant[9]);
        Assert.True(input.IsSuppressed(B));
        Assert.False(input.ObserveKey(B, true));
        Key(input, B, false);
        Key(input, B);
        Assert.Contains(",75,D", Batch(input)[10]);
    }

    [Fact]
    public void AlreadyAdmittedKeysPressedDuringTheDoorAnimationCanPreplanTheArrival()
    {
        var input = Start();
        var offer = Hold(input, Right);
        Hold(input, Left, LeftShift);
        Begin(input, offer);
        Assert.Equal(129, CarryMask(Reveal(input, 1, 11)));
    }

    [Fact]
    public void KeysCanChangeUntilTheExactTargetInputGrant()
    {
        var input=Start();
        Begin(input,Hold(input,Up));
        input.CancelSceneReset(1,"R|D1|1|10|11");
        Key(input,Up,false);
        Key(input,Left);
        input.ObserveBattleDoorReveal(1,11);
        Key(input,Down);
        Key(input,LeftShift);
        input.SetBusinessEligible(true,"ready");
        var grant=Batch(input);
        Assert.Equal(137,CarryMask(grant));
        Assert.Equal(Neutral,grant[8]);
        Assert.Equal("0",grant[9]);
    }

    [Fact]
    public void CoverDoesNotTurnActionsShortcutsOrInjectedDownsIntoMovement()
    {
        var input=Start();
        Begin(input,Hold(input,Right));
        Key(input,B);
        input.ObserveKey(Left,true,source:InputObservationSource.Injected);
        input.ObserveKey(Up,true,allowBusiness:false);
        Assert.Equal(2,CarryMask(Reveal(input,1,11)));
        Assert.True(input.IsSuppressed(B));
        Key(input,B,false);
        Key(input,B);
        Assert.Contains(",75,D",Batch(input)[10]);
    }

    [Theory]
    [InlineData(false,"2")]
    [InlineData(true,"0")]
    public void OnlyAnUninterruptedSourceDirectionContinuesADoubleTap(bool repress,string expectedRole)
    {
        var input=Start();
        Begin(input,Hold(input,Right) with { DoubleTapDirection=1 });
        if (repress)
        {
            Key(input,Right,false);
            Key(input,Right);
        }
        var grant=Reveal(input,1,11);
        Assert.Equal(2,CarryMask(grant));
        Assert.Equal(18,grant.Length);
        Assert.Equal(expectedRole,grant[17]);
    }

    [Fact]
    public void FreshOppositeInputAfterTheGrantTakesOverFromTheCarriedAxis()
    {
        var input=Start();
        Begin(input,Hold(input,Right,LeftShift));
        Assert.Equal(130,CarryMask(Reveal(input,1,11)));
        Key(input,Left);
        var turn=Batch(input);
        Assert.Contains(",65,D",turn[10]);
        Assert.Equal(128,CarryMask(turn));
        Key(input,Left,false);
        Assert.Equal(128,CarryMask(Batch(input)));
    }

    [Fact]
    public void BothInitiallyAdmittedShiftSidesCanContributeIndependently()
    {
        var input = Start();
        Begin(input, Hold(input, Right, LeftShift, RightShift));
        Key(input, LeftShift, false);
        Assert.Equal(130, CarryMask(Reveal(input, 1, 11)));
        Key(input, RightShift, false);
        Assert.Equal(2, CarryMask(Batch(input)));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void RunReleaseHasItsOwnPhysicalSequenceAndNoRawUp(bool attackFirst)
    {
        var input = Start();
        Begin(input, Hold(input, Right, LeftShift));
        Assert.Equal(130, CarryMask(Reveal(input, 1, 11)));
        if (attackFirst) Key(input, B);
        Key(input, LeftShift, false);
        if (!attackFirst) Key(input, B);
        var frames = Drain(input).Where(p => p[1] is "InputBatch" or "CarryBatch").ToArray();
        var down = frames.SelectMany(f => f[10].Split(';')).Single(e => e.EndsWith(",75,D"));
        var sequence = int.Parse(down.Split(',')[0]);
        var drop = int.Parse(frames.Last()[16]);
        Assert.Equal(attackFirst, sequence < drop);
        Assert.Equal(2, CarryMask(frames.Last()));
        Assert.DoesNotContain(frames.SelectMany(f => f[10].Split(';')), e => e.EndsWith(",160,U") || e.EndsWith(",16,U"));
    }

    [Theory]
    [InlineData("foreground_lost")]
    [InlineData("panel_opening")]
    [InlineData("text_acquired")]
    [InlineData("source_lost")]
    [InlineData("cover_replaced")]
    [InlineData("error")]
    public void InvalidatingEventsDiscardAlreadyRevokedHolds(string reason)
    {
        var input = Start();
        Begin(input, Hold(input, Right, LeftShift));
        switch (reason)
        {
            case "foreground_lost":
                input.SetForeground(false);
                input.SetForeground(true, key => key is Right or LeftShift);
                break;
            case "source_lost":
                input.ObserveSourceLost(reason);
                input.SetForeground(true, key => key is Right or LeftShift);
                break;
            case "cover_replaced":
                input.ObserveBattleDoorCover(2, null);
                break;
            case "error":
                input.AbandonBattleDoor(1, reason);
                break;
            case "text_acquired":
                var instance=input.NextInstanceGeneration("Editor");
                var lease=input.AcquireText("Editor",instance,new(input.CurrentSessionId,(IntPtr)1,(IntPtr)1,1,true));
                Assert.NotNull(lease);
                var receipt=input.ReleaseText(lease.Value,new TextExitObservation(input.CurrentSessionId,2,"blur",true));
                Assert.False(input.RequestGameKeyboard(receipt));
                break;
            default:
                input.SetBusinessEligible(false,reason);
                break;
        }
        Key(input,Up);
        Assert.Equal(0, CarryMask(Reveal(input, 1, 11)));
        Key(input, Right, false);
        Key(input, Right);
        Assert.Contains(",68,D", Batch(input)[10]);
    }

    [Theory]
    [InlineData(130, 130)]
    [InlineData(2, 2)]
    [InlineData(0, 0)]
    public void SecondDoorOnlyReusesRolesTheCurrentActorActuallyReceived(int sourceMask, int expected)
    {
        var input = Start();
        Begin(input, Hold(input, Right, LeftShift));
        var first = Reveal(input, 1, 11);
        var next = new BattleDoorOffer(11,(int)input.CurrentKeyboardEpoch,
            (int)input.ObservationGeneration,int.Parse(first[7]),sourceMask,Keys);
        Begin(input, next, 2);
        Assert.Equal(expected, CarryMask(Reveal(input, 2, 12)));
    }

    [Fact]
    public void ANewShiftSideCannotBypassSuppressionOfTheGenericBindingAtTheSecondDoor()
    {
        var input=Start();
        Begin(input,Hold(input,Right,LeftShift));
        Assert.Equal(130,CarryMask(Reveal(input,1,11)));
        Key(input,RightShift);
        Key(input,LeftShift,false);
        var latest=Drain(input).Last();
        Assert.Equal(2,CarryMask(latest));
        Assert.True(input.IsSuppressed(16));
        var next=new BattleDoorOffer(11,(int)input.CurrentKeyboardEpoch,
            (int)input.ObservationGeneration,int.Parse(latest[7]),2,Keys);
        Begin(input,next,2);
        Assert.Equal(2,CarryMask(Reveal(input,2,12)));
    }

    [Fact]
    public void AnExactArrivalResetKeepsTheHoldButCannotAcknowledgeTheOriginalCancellation()
    {
        var input=Start();
        input.ObserveBattleDoorCover(1,Hold(input,Right,LeftShift));
        input.SetBusinessEligible(false,"transition_hold");
        var original=Drain(input).Single(f=>f[1]=="Cancel");
        var pending=input.LastAppliedCancel;
        Assert.NotNull(pending);
        Assert.Equal(pending,input.CancelSceneReset(1,"R|D1|1|10|11"));
        input.ObserveBattleDoorReveal(1,11);
        input.SetBusinessEligible(true,"ready");
        Assert.False(input.IsGameKeyboardAdmitted);
        Assert.Equal(1,input.AppliedCancelCount);
        Assert.True(input.Receive(1,"I1|Cancelled|"+string.Join('|',original.Skip(2).Take(7))+"|1|1"));
        Assert.Equal(130,CarryMask(Batch(input)));
    }

    [Theory]
    [InlineData("R",1,11)]
    [InlineData("R|D1|2|10|11",1,11)]
    [InlineData("R|D1|1|11|12",1,11)]
    [InlineData("R|D1|1|10|12",1,11)]
    [InlineData("R|D1|1|10|11",2,11)]
    [InlineData("R|D1|1|10|11",1,12)]
    public void UnrelatedResetCannotPreserveTheHold(string wire,int connection,int revealedScene)
    {
        var input=Start();
        Begin(input,Hold(input,Right,LeftShift));
        input.CancelSceneReset(connection,wire);
        Assert.Equal(0,CarryMask(Reveal(input,1,revealedScene,sendReset:false)));
    }

    [Fact]
    public void NeitherAMissingResetNorTwoResetsCanBorrowAnArrival()
    {
        var missing=Start();
        Begin(missing,Hold(missing,Right,LeftShift));
        Assert.Equal(0,CarryMask(Reveal(missing,1,11,sendReset:false)));
        var duplicated=Start();
        Begin(duplicated,Hold(duplicated,Right,LeftShift));
        duplicated.CancelSceneReset(1,"R|D1|1|10|11");
        duplicated.CancelSceneReset(1,"R|D1|1|10|11");
        Assert.Equal(0,CarryMask(Reveal(duplicated,1,11,sendReset:false)));
    }

    [Fact]
    public void CaptureIsNeverRegrantedAfterAMissingRevealOrFromOSInjectedDowns()
    {
        var input = Start();
        Key(input, LeftShift);
        Assert.True(input.ObserveKey(Right,true,source:InputObservationSource.Injected));
        var offer = Hold(input);
        Begin(input, offer);
        input.SetBusinessEligible(true,"ready");
        Assert.Equal(0, CarryMask(Batch(input)));
        input.ObserveBattleDoorReveal(1,11);
        input.Heartbeat();
        Assert.Equal(0, CarryMask(Batch(input)));
        input.ObserveBattleDoorCover(1,offer);
        Assert.False(input.TryTakeOutput(out _));
    }

    [Fact]
    public void GenuineDirectionPulseInTheNewEpochStillHasBothEdgesAndNeutralFinalDirection()
    {
        var input = Start();
        Begin(input, Hold(input, Right, LeftShift));
        Assert.Equal(130, CarryMask(Reveal(input, 1, 11)));
        Key(input, Right, false);
        Key(input, Right);
        Key(input, Right, false);
        var frames=Drain(input).Where(f=>f[1] is "CarryBatch" or "InputBatch").ToArray();
        var pulse=frames.Single(f=>f[9]=="2");
        Assert.EndsWith(",68,D",pulse[10].Split(';')[0]);
        Assert.EndsWith(",68,U",pulse[10].Split(';')[1]);
        Assert.Equal(128,CarryMask(pulse));
        Assert.Equal(Neutral,pulse[8]);
    }

    private static SessionInputAuthority Start()
    {
        var input=new SessionInputAuthority(battleDoorEnabled:true);
        input.Connect(1);
        Assert.True(input.TryTakeOutput(out _));
        input.SetForeground(true);
        input.SetBusinessEligible(true,"ready");
        Assert.True(input.Receive(1,$"I1|Capability|{input.CurrentSessionId}|1|15|1|64"));
        Assert.True(input.TryTakeOutput(out var cap));
        Assert.Equal("Hd1",cap.Payload);
        Assert.Equal(0,CarryMask(Batch(input)));
        return input;
    }

    private static void Key(SessionInputAuthority input,int vk,bool down=true) =>
        input.ObserveKey(vk,down,source:InputObservationSource.Unmarked);

    private static BattleDoorOffer Hold(SessionInputAuthority input,params int[] keys)
    {
        foreach(int key in keys) Key(input,key);
        input.Heartbeat();
        var latest=Drain(input).Last();
        return new(10,(int)input.CurrentKeyboardEpoch,(int)input.ObservationGeneration,
            int.Parse(latest[7]),0,Keys);
    }

    private static void Begin(SessionInputAuthority input,BattleDoorOffer offer,int id=1)
    {
        input.ObserveBattleDoorCover(id,offer);
        input.SetBusinessEligible(false,"transition_hold");
        var cancel=Drain(input).Single(f=>f[1]=="Cancel");
        Assert.True(input.Receive(1,"I1|Cancelled|"+string.Join('|',cancel.Skip(2).Take(7))+"|1|1"));
        Assert.False(input.IsGameKeyboardAdmitted);
    }

    private static string[] Reveal(SessionInputAuthority input,int id,int scene,bool sendReset=true)
    {
        if(sendReset)input.CancelSceneReset(1,$"R|D1|{id}|{scene-1}|{scene}");
        input.ObserveBattleDoorReveal(id,scene);
        input.SetBusinessEligible(true,"ready");
        return Batch(input);
    }

    private static string[] Batch(SessionInputAuthority input) =>
        Drain(input).Single(p=>p[1] is "InputBatch" or "CarryBatch");

    private static List<string[]> Drain(SessionInputAuthority input)
    {
        var result=new List<string[]>();
        while(input.TryTakeOutput(out var packet)) result.Add(packet.Payload.Split('|'));
        return result;
    }

    private static int CarryMask(string[] parts) => parts[1]=="CarryBatch" ? int.Parse(parts[15]) : 0;
}
