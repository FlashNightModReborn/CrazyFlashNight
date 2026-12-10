using System;
using System.Reflection;
using System.Windows.Forms;
using CF7Launcher.Guardian;
using CF7Launcher.Guardian.WorldCompositor;
using Xunit;

namespace CF7Launcher.Tests.Guardian;

// This file also compiles against the frozen pre-fix source. CI copies only
// this file to that checkout and requires these three contract assertions to
// fail there. It invokes the actual controller, not a duplicate timer model.
public sealed class Issue432BaselineRegressionTests
{
    private static void Wait(WorldCompositorController controller,double now) =>
        typeof(WorldCompositorController).GetMethod("CheckGeometryRecoveryTimeout",BindingFlags.NonPublic|BindingFlags.Instance)
            .Invoke(controller,new object[] { now });

    [Fact]
    public void LegalHiddenOwnerRetiresWaitDuringAnOutstandingAwait()
    {
        using var owner=new GuardianForm();
        using var controller=WorldCompositorTests.RenderController(owner);
        Wait(controller,1000);
        // The real host is legally hidden. _starting represents an outstanding
        // resize/repaint await, so the production tick must still retire demand.
        typeof(WorldCompositorController).GetField("_starting",BindingFlags.NonPublic|BindingFlags.Instance).SetValue(controller,true);
        typeof(WorldCompositorController).GetMethod("OnTick",BindingFlags.NonPublic|BindingFlags.Instance)
            .Invoke(controller,new object[] { null,EventArgs.Empty });
        Assert.Null(Record.Exception(() => Wait(controller,61000)));
    }

    [Fact]
    public void DeadlineIsInclusiveForTheActualController()
    {
        using var owner=new Form();
        using var controller=WorldCompositorTests.RenderController(owner);
        Wait(controller,1000);
        var error=Record.Exception(() => Wait(controller,11000));
        Assert.NotNull(error);
        Assert.IsAssignableFrom<TimeoutException>(Assert.IsType<TargetInvocationException>(error).InnerException);
    }

    [Fact]
    public void SourceRebuildCannotRenewAContinuousObligation()
    {
        using var owner=new Form();
        using var controller=WorldCompositorTests.RenderController(owner);
        Wait(controller,1000);
        controller.ResetSource();
        var error=Record.Exception(() => Wait(controller,11000));
        Assert.NotNull(error);
        Assert.IsAssignableFrom<TimeoutException>(Assert.IsType<TargetInvocationException>(error).InnerException);
    }
}
