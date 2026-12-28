using CF7Launcher.Guardian;
using CF7Launcher.Guardian.Hud;
using Newtonsoft.Json.Linq;
using System.Drawing;
using System.IO;
using System.Windows.Forms;
using Xunit;

namespace CF7Launcher.Tests.Guardian
{
    public class StageMotionTests
    {
        [Fact]
        public void FirstPaintRequiresThisPlaybackAndItsHudDraw()
        {
            var data = new JObject { ["presentationId"]="motion:6", ["sceneId"]="ni.scene.4.120", ["paused"]=true };
            bool reported = false;
            var bounds = new Rectangle(0,0,StageMotionWidget.Width,StageMotionWidget.Height);
            using var layer = new StageMotionWidget(()=>bounds);
            using var bitmap = new Bitmap(bounds.Width,bounds.Height);
            using var g = Graphics.FromImage(bitmap);
            var pixels = new byte[StageMotionWidget.Bytes];
            layer.Begin("first",true,null);
            layer.Present(new MemoryStream(pixels));
            layer.SetHint("Skip");
            layer.Paint(g,1,Point.Empty);
            Assert.False(layer.ContentPainted);
            Assert.False(layer.HintShown);
            Assert.Null(WebOverlayForm.TakeMotionPaintReceipt(data,1,layer.ContentPainted,ref reported));
            pixels[^1]=255;
            layer.Present(new MemoryStream(pixels));
            Assert.Null(WebOverlayForm.TakeMotionPaintReceipt(data,2,layer.ContentPainted,ref reported));
            layer.Paint(g,1,Point.Empty);
            Assert.True(layer.ContentPainted);
            Assert.Null(WebOverlayForm.TakeMotionPaintReceipt(data,0,layer.ContentPainted,ref reported));
            Assert.False(reported);
            var receipt=WebOverlayForm.TakeMotionPaintReceipt(data,2,layer.ContentPainted,ref reported);
            Assert.True(reported);
            Assert.Equal("stageMotionPresented",(string)receipt["action"]);
            Assert.Equal("motion:6",(string)receipt["presentationId"]);
            Assert.Equal("ni.scene.4.120",(string)receipt["sceneId"]);
            Assert.Null(WebOverlayForm.TakeMotionPaintReceipt(data,3,true,ref reported));
            reported=false;
            layer.Begin("second",true,null);
            Assert.False(layer.ContentPainted);
            data["paused"]=false;
            Assert.Null(WebOverlayForm.TakeMotionPaintReceipt(data,1,true,ref reported));
            Assert.False(reported);
        }

        [Theory]
        [InlineData("movie_gk_21_5",true,true)]
        [InlineData("movie_gk_15_5",true,true)]
        [InlineData("故障转场",true,true)]
        [InlineData("故障转场",false,true)]
        [InlineData("movie_gk_21_5",false,false)]
        [InlineData("../movie_gk_21_5",true,false)]
        [InlineData("前线基地过场动画",true,false)]
        [InlineData("FakeStageClear",true,false)]
        [InlineData("电子战过场",true,true)]
        [InlineData("movie_avp_1_7",true,true)]
        [InlineData("movie_gk_24_1",true,true)]
        public void AcceptsOnlyAuditedSceneKeys(string movie,bool paused,bool valid)
        {
            var data=new JObject { ["v"]=2,["shadow"]=false,["sceneId"]="ni.scene.1.-1",["presentationId"]="motion:9",
                ["movie"]=movie,["paused"]=paused,["volume"]=0 };
            var request=new JObject { ["source"]="stage_cutscene",["panel"]="stage-motion",["cmd"]="open",["initData"]=data };
            Assert.Equal(valid, WebOverlayForm.ValidMotionRequest(request));
            data["url"]="https://example.invalid";
            Assert.False(WebOverlayForm.ValidMotionRequest(request));
            request["cmd"]="cancel";
            Assert.False(WebOverlayForm.ValidMotionRequest(request));
            data.Remove("shadow"); data.Remove("url"); data.Remove("volume"); data.Remove("paused"); data.Remove("movie");
            Assert.True(WebOverlayForm.ValidMotionRequest(request));
            data["presentationId"]="film:9";
            Assert.False(WebOverlayForm.ValidMotionRequest(request));
        }

        [Fact]
        public void MotionPolicyValidatesShadowHintAndDuration()
        {
            var data = new JObject { ["v"]=2, ["presentationId"]="motion:5", ["sceneId"]="ni.scene.4.25",
                ["movie"]="movie_gk_11_4",["shadow"]=true,["paused"]=true,["volume"]=100 };
            var request = new JObject { ["source"]="stage_cutscene", ["panel"]="stage-motion", ["cmd"]="open", ["initData"]=data };
            Assert.True(WebOverlayForm.ValidMotionRequest(request));
            data["movie"]="movie_gk_1_1";
            Assert.False(WebOverlayForm.ValidMotionRequest(request));
            data["shadow"]=0;
            Assert.False(WebOverlayForm.ValidMotionRequest(request));
            data.Remove("movie"); data.Remove("shadow"); data.Remove("paused"); data.Remove("volume");
            request["cmd"]="hint";
            data["hint"]="E / Esc 跳过动画";
            Assert.True(WebOverlayForm.ValidMotionRequest(request));
            data["hint"]="";
            Assert.True(WebOverlayForm.ValidMotionRequest(request));
            data["hint"]="bad\n";
            Assert.False(WebOverlayForm.ValidMotionRequest(request));
            data["hint"]=new string('x',97);
            Assert.False(WebOverlayForm.ValidMotionRequest(request));
            Assert.Equal(16467,WebOverlayForm.MotionBudgetMs(WebOverlayForm.MotionFrames("movie_avp_1_7")));
            Assert.Equal(5634,WebOverlayForm.MotionBudgetMs(WebOverlayForm.MotionFrames("故障转场")));
        }

        [Fact]
        public void AvpClickRequiresVisibleHintAndSamePressAcrossFramesAndDoesNotCrossMovies()
        {
            var rect = new Rectangle(11,13,2048,1152);
            using var layer = new StageMotionWidget(()=>rect);
            int clicks=0;
            var skip = new MouseEventArgs(MouseButtons.Left,1,11+1024,13+1130,0);
            var outside = new MouseEventArgs(MouseButtons.Left,1,11+1024,13+1109,0);
            var pixels = new byte[StageMotionWidget.Bytes];
            void Begin(string instance) {
                layer.Begin(instance,true,()=>clicks++);
                layer.Present(new MemoryStream(pixels));
            }
            Begin("A");
            Assert.True(layer.TryHitTest(skip.Location));
            Assert.False(layer.TryHitTest(outside.Location));
            layer.OnMouseEvent(skip,MouseEventKind.Down);
            layer.OnMouseEvent(skip,MouseEventKind.Click);
            Assert.Equal(0,clicks);
            layer.SetHint("E / Esc 跳过动画");
            object target = layer.CapturePointerTarget(skip.Location);
            layer.OnMouseEvent(skip,MouseEventKind.Down);
            layer.Present(new MemoryStream(pixels));
            layer.OnMouseEvent(skip,MouseEventKind.Up);
            layer.OnMouseEvent(skip,MouseEventKind.Click);
            Assert.Equal(1,clicks);
            layer.OnMouseEvent(outside,MouseEventKind.Down);
            layer.OnMouseEvent(skip,MouseEventKind.Click);
            layer.OnMouseEvent(skip,MouseEventKind.Down);
            layer.OnMouseEvent(skip,MouseEventKind.Cancel);
            layer.OnMouseEvent(skip,MouseEventKind.Click);
            layer.OnMouseEvent(skip,MouseEventKind.Down);
            Begin("B");
            layer.SetHint("E / Esc 跳过动画");
            layer.OnMouseEvent(skip,MouseEventKind.Click);
            Assert.NotEqual(target,layer.CapturePointerTarget(skip.Location));
            layer.OnMouseEvent(skip,MouseEventKind.Down);
            layer.SetHint("");
            layer.SetHint("E / Esc 跳过动画");
            layer.OnMouseEvent(skip,MouseEventKind.Click);
            Assert.Equal(1,clicks);
            Assert.False(layer.TryHitTest(new Point(rect.Right,rect.Bottom)));
        }

        [Fact]
        public void BindingAndHiddenWakeNeverAuthorizeStaleOrVisiblePlayback()
        {
            var msg=new JObject { ["type"]="stageMotion",["instance"]="one",["event"]="bound",["frame"]=0,["error"]="" };
            Assert.True(WebOverlayForm.ValidMotionBound(msg,"one"));
            Assert.False(WebOverlayForm.ValidMotionBound(msg,"two"));
            Assert.False(WebOverlayForm.ValidMotionFrame(msg,"one",1,19));
            msg["frame"]=1;
            Assert.False(WebOverlayForm.ValidMotionBound(msg,"one"));
            msg["frame"]=0; msg["extra"]=true;
            Assert.False(WebOverlayForm.ValidMotionBound(msg,"one"));
            Assert.True(WebOverlayForm.MayWakeMotion(true,false,false,false));
            Assert.False(WebOverlayForm.MayWakeMotion(false,false,false,false));
            Assert.False(WebOverlayForm.MayWakeMotion(true,true,false,false));
            Assert.False(WebOverlayForm.MayWakeMotion(true,false,true,false));
            Assert.False(WebOverlayForm.MayWakeMotion(true,false,false,true));
        }

        [Fact]
        public void OnlyCurrentInFlightFrameCanAdvanceOrFinish()
        {
            var m=new JObject {["type"]="stageMotion",["instance"]="a",["event"]="frame",["frame"]=1,["error"]=""};
            Assert.True(WebOverlayForm.ValidMotionFrame(m,"a",1,19));
            Assert.False(WebOverlayForm.ValidMotionFrame(m,"b",1,19));
            Assert.False(WebOverlayForm.ValidMotionFrame(m,"a",2,19));
            m["event"]="ended";
            Assert.False(WebOverlayForm.ValidMotionFrame(m,"a",1,19));
            m["frame"]=19;
            Assert.True(WebOverlayForm.ValidMotionFrame(m,"a",19,19));
            m["frame"]="19";
            Assert.False(WebOverlayForm.ValidMotionFrame(m,"a",19,19));
        }

        [Fact]
        public void SourceOverKeepsBackgroundAndReleasesSurfaceWithoutInput()
        {
            var rect=new Rectangle(101,37,1024,576);
            using var layer=new StageMotionWidget(()=>rect);
            int changes=0,refresh=0;
            layer.BoundsOrVisibilityChanged+=(_,_)=>changes++;
            layer.RepaintRequested+=(_,_)=>refresh++;
            var pixels=new byte[StageMotionWidget.Bytes];
            for (int i=0;i<pixels.Length/2;i+=4) { pixels[i+2]=128; pixels[i+3]=128; }
            using var src=new MemoryStream(pixels);
            layer.Present(src);
            Assert.Equal(rect,layer.ScreenBounds);
            Assert.True(layer.Visible && layer.MixedAlpha);
            Assert.False(layer.TryHitTest(new Point(300,130)));
            Assert.False(layer.WantsAnimationTick);
            using var output=new Bitmap(1024,576);
            using (var g=Graphics.FromImage(output)) {
                g.Clear(Color.Blue);
                layer.Paint(g,1,rect.Location);
            }
            Assert.Equal(Color.Blue.ToArgb(),output.GetPixel(24,410).ToArgb());
            Assert.InRange((int)output.GetPixel(24,50).R,127,129);
            Assert.InRange((int)output.GetPixel(24,50).B,126,128);
            src.Position=0; layer.Present(src);
            Assert.Equal(1,refresh);
            layer.Dispose();
            Assert.False(layer.Visible);
            Assert.Equal(2,changes);
        }
    }
}
