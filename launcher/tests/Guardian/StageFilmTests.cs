using System;
using System.Collections.Generic;
using CF7Launcher.Guardian;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Guardian
{
    public class StageFilmTests
    {
        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public void ClosingBoundFilmReleasesWebPauseOnceBeforeDetaching(bool pageClose)
        {
            var queue = new Queue<Action>();
            using var host = new PanelHostController(a => queue.Enqueue(a), a => a());
            void Pump() { while (queue.Count != 0) queue.Dequeue()(); }
            int releases = 0, atDetach = -1;
            host.ReleaseClosePauseForTests = () => { releases++; return true; };
            host.OpenPanel(WebOverlayForm.FilmPanel, "{}");
            Pump();
            string id = host.ActivePanelInstanceId;
            Assert.NotNull(id);
            host.PanelChanged += (name, _) => { if (name == null) atDetach = releases; };
            if (pageClose)
                Assert.True(host.TryClosePanelExact(WebOverlayForm.FilmPanel, id, true, () => true,
                    () => host.ExecutingClose.ReleaseGenericPause = true, _ => { }));
            else
                host.ClosePanel();
            Pump();
            Assert.Equal(1, atDetach);
            Assert.Equal(1, releases);
            Assert.True(host.GameOwnsInput);
            host.OpenPanel("help", "{}");
            Pump();
            host.TryClosePanelExact(WebOverlayForm.FilmPanel, id, null);
            Pump();
            Assert.Equal("help", host.ActivePanelName);
            Assert.Equal(1, releases);
            Assert.False(host.GameOwnsInput);
        }

        private static JObject Request() => JObject.Parse(@"{
            panel:'stage-film',source:'stage_pickup',cmd:'open',
            initData:{v:1,sceneId:'ni.scene.7.400',presentationId:'film:12',film:'frontline-record',
                volume:42,keyCode:70}}");

        [Fact]
        public void OnlyKnownPickupWithBoundedSettings()
        {
            var req = Request();
            Assert.True(WebOverlayForm.ValidFilmRequest(req));
            var data = (JObject)req["initData"];
            data["url"]="arbitrary";
            Assert.False(WebOverlayForm.ValidFilmRequest(req));
            data.Remove("url");
            data["film"]="other";
            Assert.False(WebOverlayForm.ValidFilmRequest(req));
            data["film"]="frontline-record";
            data["volume"]=101;
            Assert.False(WebOverlayForm.ValidFilmRequest(req));
            data["volume"]="50";
            Assert.False(WebOverlayForm.ValidFilmRequest(req));
            data["volume"]=0;
            Assert.True(WebOverlayForm.ValidFilmRequest(req));
            data["sceneId"]="ni.scene.7.400\n";
            Assert.False(WebOverlayForm.ValidFilmRequest(req));
        }

        [Fact]
        public void CancellationCarriesOnlyTheOriginalTuple()
        {
            var req = Request();
            req["cmd"]="cancel";
            Assert.False(WebOverlayForm.ValidFilmRequest(req));
            var data=(JObject)req["initData"];
            data.Remove("keyCode"); data.Remove("volume"); data.Remove("film");
            Assert.True(WebOverlayForm.ValidFilmRequest(req));
            data["presentationId"]="other";
            Assert.False(WebOverlayForm.ValidFilmRequest(req));
        }

        [Theory]
        [InlineData("ended",0,true)]
        [InlineData("failed",0,true)]
        [InlineData("presented",0,true)]
        [InlineData("skip",70,true)]
        [InlineData("skip",69,false)]
        [InlineData("skip",0,true)]
        [InlineData("skip",13,true)]
        [InlineData("skip",27,true)]
        [InlineData("ended",70,false)]
        [InlineData("end",0,false)]
        public void WebTerminalIsExactAndCannotSelectForeignKeys(string reason,int key,bool valid)
        {
            var data=(JObject)Request()["initData"];
            var msg=JObject.Parse(@"{type:'panel',panel:'stage-film',cmd:'filmEvent',
                panelInstanceId:'p1',presentationId:'film:12'}");
            msg["reason"]=reason;
            msg["keyCode"]=key;
            Assert.Equal(valid,WebOverlayForm.ValidateFilmEvent(msg,data,"p1"));
            Assert.False(WebOverlayForm.ValidateFilmEvent(msg,data,"p2"));
            msg["presentationId"]="film:10";
            Assert.False(WebOverlayForm.ValidateFilmEvent(msg,data,"p1"));
        }

        [Fact]
        public void MountFailureAndForceCloseRequireInstance()
        {
            var msg=JObject.Parse(@"{type:'panel',panel:'stage-film',cmd:'close',panelInstanceId:'p1'}");
            Assert.True(WebOverlayForm.ValidateFilmEvent(msg,null,"p1"));
            Assert.False(WebOverlayForm.ValidateFilmEvent(msg,null,"p2"));
            Assert.Null(WebOverlayForm.BuildPanelForceClosePayload("stage-film",null,"disconnected"));
            var forced=JObject.Parse(WebOverlayForm.BuildPanelForceClosePayload("stage-film","p1","disconnected"));
            Assert.Equal("p1",(string)forced["panelInstanceId"]);
        }
    }
}
