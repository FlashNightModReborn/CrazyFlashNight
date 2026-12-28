using System;
using System.Drawing;
using CF7Launcher.Guardian.WorldCompositor;
using Xunit;

namespace CF7Launcher.Tests.Guardian;

public class DevRasterTests
{
    [Theory]
    [InlineData(1600,900,540,960,540)]
    [InlineData(2160,1334,1000,1619,911)]
    [InlineData(2160,1334,1000,1620,911)]
    [InlineData(800,450,1080,800,450)]
    [InlineData(1920,720,540,960,540)]
    public void FittedRasterCanUseLessThanTheClient(int width,int height,int budget,int viewWidth,int viewHeight)
    {
        Assert.True(WorldCompositorController.MatchesDevRaster(new Size(width,height),budget,200,201,
            (viewWidth,viewHeight,201)));
    }

    [Fact]
    public void WgcRequiresAFreshSourceAfterTheRasterAck()
    {
        Size client=new(1600,900);
        Assert.Equal(new Size(960,540), WorldCompositorController.WgcRasterAfterPaint(client,540,100,101));
        Assert.Equal(new Size(1600,900), WorldCompositorController.WgcRasterAfterPaint(client,1080,100,101));
        Assert.Equal(new Size(1619,911), WorldCompositorController.WgcRasterAfterPaint(new Size(2160,1334),1000,100,101));
        foreach(var stamp in new[]{ 99d,100d,double.PositiveInfinity,double.NaN })
            Assert.Equal(Size.Empty,WorldCompositorController.WgcRasterAfterPaint(client,540,100,stamp));
        Assert.Equal(Size.Empty,WorldCompositorController.WgcRasterAfterPaint(Size.Empty,540,100,105));
    }

    [Fact]
    public void RejectUnverifiedExpiredMismatchedOrPendingPresentation()
    {
        Size client=new(1600,900);
        Assert.False(WorldCompositorController.MatchesDevRaster(client,540,200,199,(960,540,199)));
        Assert.False(WorldCompositorController.MatchesDevRaster(client,540,200,201,(960,540,202)));
        Assert.False(WorldCompositorController.MatchesDevRaster(client,540,double.NaN,201,(960,540,201)));
        Assert.False(WorldCompositorController.MatchesDevRaster(client,540,200,201,(1600,900,201)));
        Assert.False(WorldCompositorController.MatchesDevRaster(client,540,200,201,(960,542,201)));
        Assert.False(WorldCompositorController.MatchesDevRaster(client,540,200,0,default));
        Assert.False(WorldCompositorController.MatchesDevRaster(Size.Empty,540,200,201,(960,540,201)));
    }
}
