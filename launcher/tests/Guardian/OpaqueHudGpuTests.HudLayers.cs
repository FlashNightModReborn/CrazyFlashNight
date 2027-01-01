using System;
using System.Runtime.InteropServices;
using CF7Launcher.Guardian.WorldCompositor;
using Xunit;

namespace CF7Launcher.Tests.Guardian;

public sealed partial class OpaqueHudGpuTests
{
    [Fact]
    public void HudLayerProbeLeavesTheAggregateAbiIntact()
    {
        Assert.Equal(48,Marshal.SizeOf<NativeCompositorSession.HudRasterStats>());
        Assert.Equal(80,Marshal.SizeOf<NativeCompositorSession.HudLayerStats>());
        Assert.Equal(72,Marshal.OffsetOf<NativeCompositorSession.HudLayerStats>("TextureCreates").ToInt32());
    }

    [SharedWorldGpuFact(requireDisplayOn:true)]
    public void HudBandsAreAtomicAndRetireBothPlanesOnRebaseOrClear()
    {
        Run((world,scene,output,source)=>
        {
            Assert.True(world.HudBandsAvailable);
            Assert.Null(world.ReadHudLayer(-1));
            Assert.Null(world.ReadHudLayer(6));
            Assert.Throws<ArgumentException>(()=>world.SetHudRaster(5,IntPtr.Zero,0,0,0,0,0));
            const int width=80,height=54,stride=width*4+16;
            int[] bands={4,2,30,8,17,36,40,8};
            bool Submit(IntPtr ptr,int[] rects,int mask)=>world.TrySetHudRasterBands(ptr,width,height,stride,8,9,rects,mask);
            var image=Tile(width,height,stride,0,0,0,0);
            for(int i=0;i<8;i+=4)
                for(int y=bands[i+1];y<bands[i+1]+bands[i+3];y++)
                for(int x=bands[i];x<bands[i]+bands[i+2];x++)
                {
                    int at=y*stride+x*4;
                    image[at]=20;image[at+1]=(byte)(i==0?60:180);image[at+2]=220;image[at+3]=255;
                }
            WithPixels(image,p=>
            {
                Assert.False(Submit(p,bands,1));
                Assert.False(Submit(p,new[]{4,2,30,8,17,9,40,8},3));
                Assert.False(Submit(p,new[]{4,2,30,8,17,36,int.MaxValue,8},3));
                Assert.False(Submit(p,bands,0));
                Assert.True(Submit(p,bands,3));
            });
            PixelsUntil(world,scene,p=>Pixel(p,12,11,20,60,220) && Pixel(p,64,52,20,180,220)
                && Pixel(p,30,30,140,80,30),"two clipped strips and an untouched gap");
            Assert.Equal(1u,world.ReadHudRaster().VisibleLayers);
            WithPixels(Tile(width,height,stride,90,15,40,255),p=>
            {
                Assert.False(Submit(p,new[]{4,2,30,8,18,36,40,8},1));
                Assert.False(Submit(p,new[]{4,2,31,8,17,36,40,8},2));
                Assert.False(world.TrySetHudRasterRects(4,p,width,height,stride,8,9,new[]{0,0,2,2},1));
                Assert.True(Submit(p,bands,1));
            });
            PixelsUntil(world,scene,p=>Pixel(p,12,11,90,15,40) && Pixel(p,25,45,20,180,220)
                && Pixel(p,42,11,140,80,30),"upper replacement retains lower immutable image");
            WithPixels(Tile(width,height,stride,25,80,100,255),p=>Assert.True(Submit(p,bands,2)));
            PixelsUntil(world,scene,p=>Pixel(p,12,11,90,15,40) && Pixel(p,25,45,25,80,100),"lower replacement");
            var upper=world.ReadHudLayer(4).Value;
            var lower=world.ReadHudLayer(5).Value;
            Assert.Equal(2UL,upper.FullAccepted);Assert.Equal(2UL,lower.FullAccepted);
            Assert.Equal(1UL,upper.PatchFallbacks);
            Assert.Equal(2UL*30*8*4,upper.CopiedBytes);
            Assert.Equal(2UL*40*8*4,lower.CopiedBytes);
            Assert.Equal(upper.CopiedBytes,upper.UploadedBytes);
            Assert.Equal(lower.CopiedBytes,lower.UploadedBytes);
            Assert.Equal(upper.Uploads+lower.Uploads,world.ReadHudRaster().Uploads);

            WithPixels(Tile(8,8,32,50,80,110,255),p=>world.SetHudRaster(4,p,8,8,32,70,65));
            PixelsUntil(world,scene,p=>Pixel(p,72,67,50,80,110) && Pixel(p,25,45,140,80,30)
                && Pixel(p,12,11,140,80,30),"ordinary main frame retires both strips");
            WithPixels(image,p=>
            {
                Assert.False(Submit(p,bands,2));
                Assert.True(Submit(p,bands,3));
            });
            PixelsUntil(world,scene,p=>Pixel(p,25,45,20,180,220),"split after a full rebase");
            world.SetHudRaster(4,IntPtr.Zero,0,0,0,0,0);
            PixelsUntil(world,scene,p=>Pixel(p,12,11,140,80,30) && Pixel(p,25,45,140,80,30),"both strips cleared");
            Assert.Equal(1UL,world.ReadHudLayer(4).Value.Clears);
            Assert.Equal(2UL,world.ReadHudLayer(5).Value.Clears);
        });
    }

    [SharedWorldGpuFact(requireDisplayOn:true)]
    public void HudSparsePlanesPreserveOverlappingEditsAndBoundThePatchHistory()
    {
        Run((world,scene,output,source)=>
        {
            Assert.False(world.SupportsRasterDamageFor(0));
            Assert.True(world.SupportsRasterDamageFor(1));
            Assert.False(world.SupportsRasterDamageFor(2));
            Assert.False(world.SupportsRasterDamageFor(5));
            foreach(int layer in new[]{3,4})
            {
                Assert.True(world.SupportsRasterDamageFor(layer));
                const int height=24,stride=144*4+16;
                WithPixels(Tile(64,height,stride,100,0,180,255),p=>world.SetHudRaster(layer,p,64,height,stride,10,10));
                PixelsUntil(world,scene,p=>Pixel(p,11,11,100,0,180),"baseline");
                WithPixels(Tile(64,height,stride,0,0,0,0),p=>
                    Assert.True(world.TrySetHudRasterRects(layer,p,64,height,stride,10,10,new[]{2,2,8,8},1)));
                WithPixels(Tile(64,height,stride,10,210,20,255),p=>
                    Assert.True(world.TrySetHudRasterRects(layer,p,64,height,stride,10,10,new[]{6,6,8,8},1)));
                PixelsUntil(world,scene,p=>Pixel(p,11,11,100,0,180) && Pixel(p,13,13,140,80,30)
                    && Pixel(p,17,17,10,210,20),"retained transparent edit and overlapping newer patch");
                var patched=world.ReadHudLayer(layer).Value;
                Assert.Equal(2UL,patched.PatchUploads);
                Assert.Equal(64UL*height*4+2UL*8*8*4,patched.UploadedBytes);
                WithPixels(Tile(144,height,stride,60,60,60,255),p=>world.SetHudRaster(layer,p,144,height,stride,10,10));
                PixelsUntil(world,scene,p=>Pixel(p,150,11,60,60,60) && Pixel(p,17,17,60,60,60),"grown texture replaces old edits");
                WithPixels(Tile(144,height,stride,50,90,190,255),p=>
                {
                    for(int x=0;x<65;x++)
                        Assert.Equal(x<64,world.TrySetHudRasterRects(layer,p,144,height,stride,10,10,new[]{x,0,1,1},1));
                    world.SetHudRaster(layer,p,144,height,stride,10,10);
                });
                PixelsUntil(world,scene,p=>Pixel(p,150,11,50,90,190),"rebase after patch limit");
                var stats=world.ReadHudLayer(layer).Value;
                Assert.Equal(3UL,stats.FullAccepted);Assert.Equal(66UL,stats.PatchAccepted);
                Assert.Equal(1UL,stats.PatchFallbacks);Assert.Equal(2UL,stats.TextureCreates);
                Assert.Equal(patched.CopiedBytes+2UL*144*height*4+65*4,stats.CopiedBytes);
                world.SetHudRaster(layer,IntPtr.Zero,0,0,0,0,0);
                PixelsUntil(world,scene,p=>Pixel(p,11,11,140,80,30),"layer clear");
            }
        });
    }
}
