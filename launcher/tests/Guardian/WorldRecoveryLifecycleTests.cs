using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.ExceptionServices;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using CF7Launcher.Guardian;
using CF7Launcher.Guardian.WorldCompositor;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Guardian;

// Actual Host await and input/pause paths with a controlled monotonic clock and
// repaint completion. No WGC/Flash result is inferred from this test fixture.
public sealed class WorldRecoveryLifecycleTests
{
    private sealed class Fixture : IDisposable
    {
        internal double Now;
        internal bool Present=true;
        internal readonly Form Owner=new Form { ShowInTaskbar=false };
        internal readonly WorldCompositorController Controller;
        internal Fixture()
        {
            string root=Path.GetFullPath(Path.Combine(AppContext.BaseDirectory,"..","..","..",".."));
            Controller=new(Owner,Owner,()=>IntPtr.Zero,()=>Present,_=>{},root,()=>false,_=>{},monotonicMs:()=>Now);
            ((System.Windows.Forms.Timer)typeof(WorldCompositorController).GetField("_timer",BindingFlags.NonPublic|BindingFlags.Instance).GetValue(Controller)).Stop();
            Owner.Show();
            Controller.SynchronizePresentationOwnership();
        }
        internal void Suppress() { Present=false; Controller.SynchronizePresentationOwnership(); }
        internal void Resume() { Present=true; Controller.SynchronizePresentationOwnership(); }
        public void Dispose() { Controller.Dispose(); Owner.Dispose(); }
    }

    [Theory]
    [InlineData(0)] [InlineData(2000)] [InlineData(9900)] [InlineData(10000)] [InlineData(60000)]
    public void RetiredAwaitCannotCommitAfterLegalSuppressionAndReentry(double stay) => Sta(() => {
        using var f=new Fixture();
        var pending=new TaskCompletionSource<double>();
        CancellationToken token=default;
        var old=f.Controller.AwaitRecoveryPaint(0,(_,deadline,cancel)=> {
            Assert.Equal(10000,deadline); token=cancel; return pending.Task;
        },()=>true);
        f.Now=4000;
        f.Suppress();
        Assert.True(token.IsCancellationRequested);
        f.Now+=stay;
        f.Resume();
        pending.SetResult(f.Now);
        Assert.Null(Finish(old));
        var fresh=Finish(f.Controller.AwaitRecoveryPaint(f.Now,(_,deadline,_)=> {
            Assert.Equal(f.Now+10000,deadline); return Task.FromResult(f.Now+1);
        },()=>true));
        Assert.True(fresh.HasValue);
        Assert.True(f.Controller.TryAcceptRecoveryPaint(fresh.Value,out _));
    });

    [Fact]
    public void OuterAwaitMustRecheckTheReceiptBeforeAdvancingAnyFence() => Sta(() => {
        using var f=new Fixture();
        var receipt=Finish(f.Controller.AwaitRecoveryPaint(0,(_,_,_)=>Task.FromResult(1d),()=>true));
        f.Suppress(); f.Now=60000; f.Resume();
        Assert.False(f.Controller.TryAcceptRecoveryPaint(receipt.Value,out _));
        Assert.True(f.Controller.KeyboardBlockRequested);
    });

    [Fact]
    public void ExceptionAfterSuppressionIsRetiredEvenBeforeAnotherTick() => Sta(() => {
        using var f=new Fixture();
        var pending=new TaskCompletionSource<double>();
        var task=f.Controller.AwaitRecoveryPaint(0,(_,_,_)=>pending.Task,()=>true);
        f.Present=false; // deliberately no event/tick: catch must consult live authority
        f.Now=60000;
        pending.SetException(new TimeoutException("old repaint"));
        Assert.Null(Finish(task));
        Assert.False((bool)JObject.FromObject(f.Controller.PauseDiagnostics())["recoveryFaulted"]);
    });

    [Theory]
    [InlineData(9999,false)] [InlineData(10000,true)] [InlineData(10001,true)]
    public void CurrentRepaintUsesTheSameInclusiveBudget(double now,bool timeout) => Sta(() => {
        using var f=new Fixture();
        var pending=new TaskCompletionSource<double>();
        var task=f.Controller.AwaitRecoveryPaint(0,(_,_,_)=>pending.Task,()=>true);
        f.Now=now;
        pending.SetResult(now);
        if(timeout) Assert.IsAssignableFrom<TimeoutException>(Record.Exception(()=>Finish(task)));
        else Assert.True(f.Controller.TryAcceptRecoveryPaint(Finish(task).Value,out _));
    });

    [Theory]
    [InlineData(false)] [InlineData(true)]
    public void NativeFailureIsRetryableOnlyWhenItsCurrentBudgetExpired(bool expired) => Sta(() => {
        using var f=new Fixture();
        var pending=new TaskCompletionSource<double>();
        var task=f.Controller.AwaitRecoveryPaint(0,(_,_,_)=>pending.Task,()=>true);
        f.Now=expired ? 10000 : 500;
        pending.SetException(new InvalidOperationException("native repaint unconfirmed"));
        var error=Record.Exception(()=>Finish(task));
        if(expired) Assert.IsAssignableFrom<TimeoutException>(error);
        else Assert.IsType<InvalidOperationException>(error);
    });

    [Fact]
    public void ReplacedSourceReceiptCannotCompleteOrFaultTheNewOwner() => Sta(() => {
        using var f=new Fixture();
        bool sourceCurrent=true;
        var pending=new TaskCompletionSource<double>();
        var task=f.Controller.AwaitRecoveryPaint(0,(_,_,_)=>pending.Task,()=>sourceCurrent);
        sourceCurrent=false;
        f.Now=10000;
        pending.SetException(new InvalidOperationException("retired source"));
        Assert.Null(Finish(task));
    });

    [Theory]
    [InlineData(false)] [InlineData(true)]
    public void InputBridgeFailureBelongsToItsSourceEvenWhenTheHwndValueIsReused(bool reset) => Sta(() => {
        using var f=new Fixture();
        var pending=new TaskCompletionSource<NativePointerBridge>();
        var task=f.Controller.AwaitInputBridge(IntPtr.Zero,()=>pending.Task);
        if(reset) f.Controller.ResetSource(); // source revision changes even with the same HWND value
        else f.Suppress(); // input source remains owned while a full-screen panel is present
        pending.SetException(new InvalidOperationException("broker READY failed"));
        if(reset) Assert.Null(Finish(task));
        else Assert.IsType<InvalidOperationException>(Record.Exception(()=>Finish(task)));
    });

    [Fact]
    public void RetiredInputSurfaceCannotCloseItsSuccessorAfterStartupFailure() => Sta(() => {
        using var f=new Fixture();
        bool ownsSurface=true;
        var pending=new TaskCompletionSource<NativePointerBridge>();
        var task=f.Controller.AwaitInputBridge(IntPtr.Zero,()=>pending.Task,()=>ownsSurface);
        ownsSurface=false;
        pending.SetException(new TimeoutException("retired input renewal"));
        Assert.Null(Finish(task));
    });

    [Fact]
    public void RetiringTimingDoesNotReleasePauseOrClearInputProtection()
    {
        using var owner=new GuardianForm();
        using var controller=WorldCompositorTests.RenderController(owner);
        int releases=0;
        var pause=new CaptureRecoveryPause(()=>1,(message,_)=> {
            if(!(bool)JObject.Parse(message.TrimEnd('\0'))["hold"]) ++releases;
            return true;
        });
        controller.ConfigureCaptureRecoveryPause(pause);
        pause.Hold(7,new IntPtr(21),3,0);
        controller.BeginCaptureWait(CaptureWaitReason.GeometryInvalid,false);
        controller.UpdatePresentationDemand(false,"full_screen_panel");
        controller.EndCaptureWait(); // retirement has no successful receipt
        Assert.Equal(0,releases);
        Assert.True(controller.KeyboardBlockRequested);
        Assert.True(pause.AwaitsHoldAck);
    }

    [Fact]
    public void PendingAndLastAppliedNightProfilesBothProtectTheSource() => Sta(() => {
        using var f = new Fixture();
        var world = f.Controller;
        Assert.False(world.NightVisionSourceSensitive);
        WorldLightingFrame Frame(long seq, long scene, bool night) => new() {
            Sequence=seq, Scene=scene, Ready=true, Mode=night ? "夜视仪" : "光照",
            Light=1, NightVisionRequested=night, Parameters=new double[] {1,1,1,1,0,0,0,0}
        };
        world.Adopt(Frame(1, 1, false));
        Assert.False(world.NightVisionSourceSensitive);
        world.Adopt(Frame(2, 2, true)); // lighting for the new scene is still pending
        Assert.True(world.NightVisionSourceSensitive);
        var applied = typeof(WorldCompositorController).GetField("_appliedNightVision", BindingFlags.NonPublic|BindingFlags.Instance);
        applied.SetValue(world, new NightVisionProfile { Native = new float[] { 1 } });
        world.Adopt(Frame(3, 2, false));
        Assert.True(world.NightVisionSourceSensitive);
        applied.SetValue(world, NightVisionProfile.None);
        Assert.False(world.NightVisionSourceSensitive);
    });

    private sealed class PointerSink : IWorldPointerSink
    {
        public PointerPostStatus Send(in PointerPacket packet, System.Drawing.Point point) => PointerPostStatus.Posted;
        public bool RaiseMinEpoch(uint epoch) => true;
        public long EndpointConsumedSeq => 0;
    }

    [SharedWorldGpuFact]
    public void OnlyPanelWithdrawalKeepsTheOpaqueSurfaceWhileCaptureIsRetired() => Sta(() => {
        string module = Path.Combine(Environment.GetEnvironmentVariable("CF7_TEST_SHARED_WORLD_CANDIDATE"),
            "runtime", NativeCompositorSession.ModuleName);
        using var f = new Fixture();
        var world = f.Controller;
        var surface = new WorldCompositionSurface(() => f.Owner.Handle, new PointerSink()) { Owner=f.Owner };
        surface.Bounds = f.Owner.RectangleToScreen(f.Owner.ClientRectangle);
        surface.Show();
        FieldInfo Field(string name) => typeof(WorldCompositorController).GetField(name, BindingFlags.NonPublic|BindingFlags.Instance);
        Field("_surface").SetValue(world, surface.Input);
        Field("_compositionScene").SetValue(world, CompositionSceneHost.Create(surface.Handle, module));
        Field("_active").SetValue(world, true);
        world.PanelTakingOver = () => true;
        f.Suppress();
        Assert.True(surface.Visible);
        Assert.True((bool)Field("_recoveryCover").GetValue(world));
        Assert.False((bool)Field("_active").GetValue(world));
        f.Resume();
        Assert.True((bool)Field("_recoveryCover").GetValue(world)); // demand alone is not a frame
        world.PanelTakingOver = () => false;
        Field("_active").SetValue(world, true);
        f.Suppress();
        Assert.False(surface.Visible);
    });

    private static T Finish<T>(Task<T> task)
    {
        var clock=Stopwatch.StartNew();
        while(!task.IsCompleted && clock.ElapsedMilliseconds<3000) { Application.DoEvents(); Thread.Sleep(1); }
        Assert.True(task.IsCompleted,"Controlled repaint did not settle");
        return task.GetAwaiter().GetResult();
    }

    private static void Sta(Action action)
    {
        Exception error=null;
        var thread=new Thread(()=> { try { action(); } catch(Exception caught) { error=caught; } }) { IsBackground=true };
        thread.SetApartmentState(ApartmentState.STA); thread.Start();
        Assert.True(thread.Join(10000),"Host lifecycle test did not finish");
        if(error!=null) ExceptionDispatchInfo.Capture(error).Throw();
    }
}
