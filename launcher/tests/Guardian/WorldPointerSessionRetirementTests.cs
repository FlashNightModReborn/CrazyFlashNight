using System;
using System.Drawing;
using System.Reflection;
using System.Runtime.ExceptionServices;
using System.Threading;
using System.Windows.Forms;
using CF7Launcher.Guardian.WorldCompositor;
using Xunit;

namespace CF7Launcher.Tests.Guardian;

public sealed class WorldPointerSessionRetirementTests
{
    private sealed class Sink : IWorldPointerSink
    {
        public PointerPostStatus Send(in PointerPacket p,Point point) => throw new InvalidOperationException("HUD leaked into world");
        public bool RaiseMinEpoch(uint epoch) => true;
        public long EndpointConsumedSeq => 0;
    }
    private sealed class Hud : IWorldHudInput
    {
        internal bool Hit,FailCancel;
        internal int Downs,Ups,Cancelled;
        public object HitTest(Point point) => Hit?this:null;
        public void Dispatch(int m,Point point,uint data,object target)
        {
            if(m==0x201)++Downs;
            if(m==0x202)++Ups;
        }
        public void Cancel() {
            ++Cancelled;
            if(FailCancel)throw new InvalidOperationException("fixture");
        }
    }
    private static void OnSta(Action action)
    {
        ExceptionDispatchInfo failure=null;
        var thread=new Thread(()=> {
            try { action(); }
            catch(Exception e) { failure=ExceptionDispatchInfo.Capture(e); }
        }) { IsBackground=true };
        thread.SetApartmentState(ApartmentState.STA);
        thread.Start();
        Assert.True(thread.Join(10000));
        failure?.Throw();
    }

    [Theory]
    [InlineData(false,false)]
    [InlineData(false,true)]
    [InlineData(true,false)]
    [InlineData(true,true)]
    public void RetiringWorldReleasesTheActualHudBeforeItsNextSession(bool detach,bool pumpCancel) => OnSta(()=> {
        using var root=new Form();
        var hwnd=root.Handle;
        var a=new Hud{Hit=true};
        var b=new Hud();
        var hud=new WorldHudInputLayers(a,b);
        var point=new Point(120,110);
        WorldPointerSession Create()
        {
            var session=new WorldPointerSession(root,root,()=>hwnd,new Sink(),physicalButtons:()=>0);
            session.SetHudInput(hud);
            session.PresentOutput();
            return session;
        }
        using var previous=Create();
        Assert.True(previous.IntakePointer(0x201,point,0));
        Application.DoEvents();
        Assert.Equal(1,a.Downs);
        Assert.True(previous.IntakePointer(0x202,point,0));
        if(detach)previous.SetHudInput(null);
        previous.HideOutput();
        previous.CancelPointer();
        if(pumpCancel)Application.DoEvents();
        var beforeDispose=a.Cancelled;
        previous.Dispose();
        previous.Dispose();
        Assert.Equal(pumpCancel?beforeDispose:1,a.Cancelled);
        Assert.True(a.Cancelled>0);
        Assert.Equal(0,a.Ups);
        int retired=a.Cancelled;
        a.Hit=false;
        b.Hit=true;
        using var next=Create();
        Assert.True(next.IntakePointer(0x201,point,0));
        Assert.True(next.IntakePointer(0x202,point,0));
        Application.DoEvents();
        Assert.Equal(retired,a.Cancelled);
        Assert.Equal(1,b.Downs);
        Assert.Equal(1,b.Ups);
        Assert.Equal(hwnd,root.Handle);
        Assert.False(root.Visible);
    });

    [Fact]
    public void FrontFailureStillReleasesBack()
    {
        var front=new Hud{FailCancel=true};
        var back=new Hud();
        var layers=new WorldHudInputLayers(front,back);
        Assert.Throws<InvalidOperationException>(()=>layers.Cancel());
        Assert.Equal(1,front.Cancelled);
        Assert.Equal(1,back.Cancelled);
    }

    [Fact]
    public void OwnerFirstDisposalReleasesHudAndDoesNotPostAQueuedUp() => OnSta(()=> {
        using var owner=new Form();
        _=owner.Handle;
        using var popup=new WorldCompositionSurface(()=>IntPtr.Zero,new Sink(),physicalButtons:()=>0) {Owner=owner};
        _=popup.Handle;
        var hud=new Hud {Hit=true};
        using var session=popup.Input;
        session.SetHudInput(hud);
        Assert.True(session.IntakePointer(0x201,Point.Empty,0));
        Application.DoEvents();
        Assert.Equal(1,hud.Downs);
        Assert.True(session.IntakePointer(0x202,Point.Empty,0));
        owner.Dispose();
        Assert.True(popup.IsDisposed);
        Assert.Equal(1,hud.Cancelled);
        Application.DoEvents();
        session.Dispose();
        Assert.Equal(1,hud.Cancelled);
        Assert.Equal(0,hud.Ups);
    });

    [Fact]
    public void PhysicalPollRequiresAReleaseBarrier() => OnSta(()=> {
        using var owner=new Form();
        var window=owner.Handle;
        int polls=0;
        using var session=new WorldPointerSession(owner,owner,()=>window,new Sink(),
            physicalButtons:()=>{++polls;return 0;});
        session.FlushMove();
        Assert.Equal(0,polls);
        session.SetHudInput(new Hud{Hit=true});
        Assert.True(session.IntakePointer(0x201,Point.Empty,0));
        session.SetHudInput(null);
        session.FlushMove();
        Assert.Equal(1,polls);
        Assert.False(session.IsDragging);
        session.FlushMove();
        Assert.Equal(1,polls);
    });

    [Fact]
    public void PopupFixtureBindsTheSessionToTheController() => OnSta(()=> {
        using var popup=new WorldCompositionSurface(()=>IntPtr.Zero,new Sink());
        using var session=popup.Input;
        var field=typeof(WorldCompositorController).GetField("_surface",BindingFlags.NonPublic|BindingFlags.Instance);
        Assert.NotNull(field);
        Assert.True(field.FieldType.IsInstanceOfType(session));
        Assert.Same(popup,session.Output);
    });
}
