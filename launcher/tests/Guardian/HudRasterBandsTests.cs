using System;
using System.Collections.Generic;
using System.Drawing;
using CF7Launcher.Guardian.WorldCompositor;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Guardian;

public sealed class HudRasterBandsTests
{
    private sealed class Scene : IWorldRasterScene, IWorldRasterBandScene, IWorldRasterDamageScene
    {
        public bool SupportsDamage => true;
        public bool SupportsBands { get; set; } = true;
        public bool Accept { get; set; } = true;
        public int Full, Patches, Clears;
        public readonly List<(int Mask, int[] Bands, IntPtr Source)> Calls = new();
        public bool TryUploadBands(IntPtr pixels,int width,int height,int stride,int x,int y,int[] bands,int mask)
        {
            Calls.Add((mask,(int[])bands.Clone(),pixels));
            return Accept;
        }
        public bool TryUploadDamage(IntPtr pixels,int width,int height,int stride,int x,int y,int[] rectangles,int count)
        { Patches++; return true; }
        public void UploadHud(IntPtr pixels,int width,int height,int stride,int x,int y) => Full++;
        public void ClearHud(IntPtr transparent) => Clears++;
    }

    private static readonly Rectangle Top = new(10,0,80,12);
    private static readonly Rectangle Bottom = new(0,170,60,30);
    private static readonly HudRasterBands Pair = new(Top,Bottom);
    private static readonly Rectangle Output = new(0,0,100,200);
    private static readonly IntPtr Pointer = new(4096);

    [Fact]
    public void SplitUsesLargestEmptyGapWithAllVisibleOverlaps()
    {
        var pair=HudRasterBands.Plan(new[]{ Bottom, new Rectangle(60,7,40,20), Top });
        Assert.Equal(new HudRasterBands(new Rectangle(10,0,90,27),Bottom),pair);
        Assert.Null(HudRasterBands.Plan(new[]{Bottom,Top,new Rectangle(1,8,1,170)}));
        Assert.Null(HudRasterBands.Plan(new[]{Top}));
        Assert.Null(HudRasterBands.Plan(new[]{Top,new Rectangle(0,43,8,10)}));
        Assert.Null(HudRasterBands.Plan(new[]{Top,Rectangle.Empty,Bottom}));
        Assert.Null(HudRasterBands.Plan(new[]{new Rectangle(0,0,100,200),new Rectangle(0,268,100,220)}));
    }

    [Fact]
    public void DirtyUpdatesSkipUnchangedHalfAndCannotReusePlaneAfterHideOrSingle()
    {
        var scene=new Scene();
        using var p=new WorldRasterPresentation();
        p.Adopt(scene,Output,true);
        void Frame(Rectangle[] dirty,HudRasterBands? pair) =>
            Assert.True(p.TryPresent(Pointer,100,200,400,Point.Empty,dirty,pair));
        Frame(null,Pair);
        Frame(new[]{ Top },Pair);
        Frame(new[]{ Bottom },Pair);
        Frame(new[]{ new Rectangle(10,81,5,18) },Pair);
        Assert.Equal(3UL,p.Uploads);
        Assert.Equal(2 * Pair.ByteCount(3),p.UploadedBytes);
        Assert.Equal(new[]{3,1,2},scene.Calls.ConvertAll(c=>c.Mask));
        Frame(new[]{ Bottom },null);
        Assert.Equal(1,scene.Full);
        Assert.Equal(0,scene.Patches);
        Frame(new[]{ Bottom },null);
        Assert.Equal(1,scene.Patches);
        Frame(new[]{ Top },Pair);
        Assert.Equal(3,scene.Calls[^1].Mask);
        p.Hide(); p.Hide();
        Assert.Equal(1,scene.Clears);
        Frame(new[]{ Bottom },Pair);
        Assert.Equal(3,scene.Calls[^1].Mask);
        Frame(new[]{ Top },new HudRasterBands(Top,new Rectangle(5,170,60,30)));
        Assert.Equal(3,scene.Calls[^1].Mask);
    }

    [Fact]
    public void ClipWithOriginalStrideAndNegativeOriginRebasesWithoutLeavingBottom()
    {
        var scene=new Scene();
        using var p=new WorldRasterPresentation();
        p.Adopt(scene,new Rectangle(0,0,88,190),true);
        Assert.True(p.TryPresent(Pointer,100,200,440,new Point(-12,-7),null,Pair));
        var call=Assert.Single(scene.Calls);
        Assert.Equal(IntPtr.Add(Pointer,7*440+12*4),call.Source);
        Assert.Equal(new[]{0,0,78,5,0,163,48,27},call.Bands);
        Assert.Equal((ulong)(78*5+48*27)*4,p.UploadedBytes);
        Assert.True(p.TryPresent(Pointer,100,200,440,new Point(-12,-20),new[]{Bottom},Pair));
        Assert.Equal(1,scene.Full);
        Assert.Single(scene.Calls);
    }

    [Fact]
    public void RejectedSplitFallsBackAndOldBackendNeverReceivesPair()
    {
        var scene=new Scene();
        using var p=new WorldRasterPresentation();
        p.Adopt(scene,Output,true);
        p.TryPresent(Pointer,100,200,400,Point.Empty,null,Pair);
        scene.Accept=false;
        p.TryPresent(Pointer,100,200,400,Point.Empty,new[]{Top},Pair);
        Assert.Equal(1,scene.Full);
        Assert.Equal(0,scene.Patches);
        p.Hide();
        scene.SupportsBands=false;
        Assert.False(p.SupportsBands);
        p.TryPresent(Pointer,100,200,400,Point.Empty,null,Pair);
        Assert.Equal(2,scene.Full);
        Assert.Equal(2,scene.Calls.Count);
    }

    [Fact]
    public void TelemetryPreservesLegacyCountersAndCountsBothPlanesOnce()
    {
        var payload = new JObject { ["rasterUploadedBytes"]=17 };
        Assert.Same(payload,WorldCompositorController.WithHudPlanes(payload,null,3));
        Assert.Null(payload["hudRaster"]);
        var layers = new NativeCompositorSession.HudLayerStats[6];
        for (uint i=0;i<6;i++)
            layers[i]=new NativeCompositorSession.HudLayerStats {
                Layer=i, FullUploads=i, PatchUploads=2, UploadedBytes=100+i, CopiedBytes=200+i };
        WorldCompositorController.WithHudPlanes(payload,layers,3);
        Assert.Equal(17,(int)payload["rasterUploadedBytes"]);
        var hud=payload["hudRaster"];
        Assert.Equal(3,(int)hud["epoch"]);
        Assert.Equal(615,(int)hud["uploadedBytes"]);
        Assert.Equal(1215,(int)hud["copiedBytes"]);
        Assert.Equal(27,(int)hud["uploads"]);
        Assert.Equal(4,(int)hud["planes"][5]["layer"]);
        Assert.Equal(5,(int)hud["planes"][5]["plane"]);
    }
}
