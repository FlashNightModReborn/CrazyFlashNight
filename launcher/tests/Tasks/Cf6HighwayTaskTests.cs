using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;
using Xunit;
using CF7Launcher.Bus;
using CF7Launcher.Guardian;
using CF7Launcher.Tasks;

namespace CF7Launcher.Tests.Tasks
{
    public class Cf6HighwayTaskTests
    {
        private static JObject ValidKeys() => new JObject
        {
            ["up"] = 87,
            ["down"] = 83,
            ["left"] = 65,
            ["right"] = 68,
            ["fire"] = 74,
            ["boost"] = 75
        };

        private static JObject Data(
            string id = "cf6hw:1",
            string route = "historical") => new JObject
        {
            ["v"] = 1,
            ["sessionId"] = id,
            ["slot"] = "bookrun_cf6_test",
            ["sceneId"] = "scene:a07",
            ["routeId"] = route,
            ["seed"] = 12345,
            ["keys"] = ValidKeys()
        };

        private static JObject TuplePayload(JObject d) => new JObject
        {
            ["v"] = 1,
            ["sessionId"] = d["sessionId"],
            ["slot"] = d["slot"],
            ["sceneId"] = d["sceneId"],
            ["routeId"] = d["routeId"]
        };

        private static JObject Web(
            string cmd,
            string call,
            JObject payload,
            string instance = "panel:1") => new JObject
        {
            ["panel"] = "cf6-highway",
            ["domain"] = "cf6-highway",
            ["cmd"] = cmd,
            ["callId"] = call,
            ["panelInstanceId"] = instance,
            ["payload"] = payload
        };

        private static JObject Reply(JObject sent, string phase, string op, bool success = true, string error = "")
        {
            var r = new JObject
            {
                ["v"] = 1,
                ["callId"] = sent["callId"],
                ["sessionId"] = sent["sessionId"],
                ["slot"] = sent["slot"],
                ["sceneId"] = sent["sceneId"],
                ["routeId"] = sent["routeId"],
                ["panelInstanceId"] = sent["panelInstanceId"],
                ["operation"] = op,
                ["success"] = success,
                ["phase"] = phase,
                ["error"] = error
            };
            return r;
        }

        [Theory]
        [InlineData("historical")]
        [InlineData("type61")]
        public void BuildOpenDataAcceptsBothCf6Routes(string route)
        {
            JObject d = Data("cf6hw:42", route);
            JObject built = Cf6HighwayTask.BuildOpenData("cf6_a07", d.ToString());
            Assert.NotNull(built);
            Assert.Equal(route, built.Value<string>("routeId"));
        }

        [Fact]
        public void BuildOpenDataRejectsInvalidSourceRouteKeysOrExtraFields()
        {
            JObject d = Data();
            Assert.Null(Cf6HighwayTask.BuildOpenData("other_source", d.ToString()));

            var badRoute = (JObject)d.DeepClone();
            badRoute["routeId"] = "lee";
            Assert.Null(Cf6HighwayTask.BuildOpenData("cf6_a07", badRoute.ToString()));

            var badId = (JObject)d.DeepClone();
            badId["sessionId"] = "bookcomic:1";
            Assert.Null(Cf6HighwayTask.BuildOpenData("cf6_a07", badId.ToString()));

            var badKey = (JObject)d.DeepClone();
            badKey["keys"]["fire"] = 999;
            Assert.Null(Cf6HighwayTask.BuildOpenData("cf6_a07", badKey.ToString()));

            var extraField = (JObject)d.DeepClone();
            extraField["activePlayMs"] = 999999;
            Assert.Null(Cf6HighwayTask.BuildOpenData("cf6_a07", extraField.ToString()));
        }

        [Fact]
        public void HostClockTracksActiveIntervalsExcludesPauseAndWindowBlurAndClamps()
        {
            long now = 1000L;
            var sent = new List<JObject>();
            var closed = new List<string>();
            using var task = new Cf6HighwayTask(
                () => true,
                s => { sent.Add(JObject.Parse(s.TrimEnd('\0'))); return true; },
                10000,
                () => now);
            task.SetPostToWeb(s => { }, null, closed.Add);

            JObject d = Data("cf6hw:7", "type61");
            Assert.True(task.Reserve(d));
            Assert.True(task.Bind("panel:1", d.ToString()));

            // Title screen: not active yet -> 0 ms.
            now += 5000;
            Assert.Equal(0L, task.GetAccumulatedActivePlayMsForTests());

            // Begin active driving.
            JObject actOn = TuplePayload(d);
            actOn["active"] = true;
            JObject actOff = TuplePayload(d);
            actOff["active"] = false;

            task.HandleWebRequest("activity", Web("activity", "a1", actOn));
            Assert.Empty(sent); // Host-local clock gating does not spam Flash.
            now += 12500;
            Assert.Equal(12500L, task.GetAccumulatedActivePlayMsForTests());

            // Pause modal stops clock.
            task.HandleWebRequest("activity", Web("activity", "a2", actOff));
            now += 8000;
            Assert.Equal(12500L, task.GetAccumulatedActivePlayMsForTests());

            // Resume driving, then OS window loses focus (auto-pauses clock).
            task.HandleWebRequest("activity", Web("activity", "a3", actOn));
            now += 3500;
            task.OnWindowFocusChanged(false);
            now += 15000;
            Assert.Equal(16000L, task.GetAccumulatedActivePlayMsForTests());

            // Regain focus -> resumes counting.
            task.OnWindowFocusChanged(true);
            now += 4000;
            Assert.Equal(20000L, task.GetAccumulatedActivePlayMsForTests());

            // Complete sends authoritative activePlayMs = 20000 to Flash.
            task.HandleWebRequest("complete", Web("complete", "c1", TuplePayload(d)));
            JObject finishCmd = Assert.Single(sent);
            Assert.Equal("cf6HighwayFinish", finishCmd.Value<string>("action"));
            Assert.Equal("complete", finishCmd.Value<string>("reason"));
            Assert.Equal(20000L, finishCmd.Value<long>("activePlayMs"));

            // Finish ack retires session and closes exact panel instance.
            task.HandleFlashResponse(Reply(finishCmd, "finished", "finish"), null);
            Assert.Equal("panel:1", Assert.Single(closed));
            Assert.False(task.Reserve(d)); // Retired tombstone prevents replay.
        }

        [Fact]
        public void DirectSkipFromTitleSendsZeroActivePlayMsAndClosesOnFinished()
        {
            long now = 500L;
            var sent = new List<JObject>();
            var closed = new List<string>();
            using var task = new Cf6HighwayTask(
                () => true,
                s => { sent.Add(JObject.Parse(s.TrimEnd('\0'))); return true; },
                10000,
                () => now);
            task.SetPostToWeb(s => { }, null, closed.Add);

            JObject d = Data("cf6hw:9", "historical");
            Assert.True(task.Reserve(d));
            Assert.True(task.Bind("panel:9", d.ToString()));
            now += 60000; // Sat on title screen for 60s before clicking Skip.

            task.HandleWebRequest("skip", Web("skip", "skip1", TuplePayload(d), "panel:9"));
            JObject cmd = Assert.Single(sent);
            Assert.Equal("cf6HighwayFinish", cmd.Value<string>("action"));
            Assert.Equal("skip", cmd.Value<string>("reason"));
            Assert.Equal(0L, cmd.Value<long>("activePlayMs"));

            // Unwrapped real AS2 envelope closes exact panel instance.
            task.HandleFlashResponse(new JObject
            {
                ["task"] = "cf6_highway_response",
                ["payload"] = Reply(cmd, "finished", "finish")
            }, null);
            Assert.Equal("panel:9", Assert.Single(closed));
        }

        [Fact]
        public void RetreatClosesOnRetreatedPhaseAndClampsExcessiveClock()
        {
            long now = 0L;
            var sent = new List<JObject>();
            var closed = new List<string>();
            using var task = new Cf6HighwayTask(
                () => true,
                s => { sent.Add(JObject.Parse(s.TrimEnd('\0'))); return true; },
                10000,
                () => now);
            task.SetPostToWeb(s => { }, null, closed.Add);

            JObject d = Data("cf6hw:12", "type61");
            Assert.True(task.Reserve(d));
            Assert.True(task.Bind("panel:12", d.ToString()));

            JObject actOn = TuplePayload(d);
            actOn["active"] = true;
            task.HandleWebRequest("activity", Web("activity", "a1", actOn, "panel:12"));
            now += Cf6HighwayTask.MaxActivePlayMs + 999999L;

            task.HandleWebRequest("retreat", Web("retreat", "r1", TuplePayload(d), "panel:12"));
            JObject cmd = Assert.Single(sent);
            Assert.Equal("retreat", cmd.Value<string>("reason"));
            Assert.Equal(Cf6HighwayTask.MaxActivePlayMs, cmd.Value<long>("activePlayMs"));

            task.HandleFlashResponse(Reply(cmd, "retreated", "finish"), null);
            Assert.Equal("panel:12", Assert.Single(closed));
        }

        [Fact]
        public void ForeignInstanceAndStaleRepliesCannotAffectNewSession()
        {
            var sent = new List<JObject>();
            var closed = new List<string>();
            var posts = new List<string>();
            using var task = new Cf6HighwayTask(
                () => true,
                s => { sent.Add(JObject.Parse(s.TrimEnd('\0'))); return true; });
            task.SetPostToWeb(posts.Add, null, closed.Add);

            JObject d1 = Data("cf6hw:101");
            Assert.True(task.Reserve(d1));
            Assert.True(task.Bind("panel:101", d1.ToString()));

            // Foreign panel instance is ignored.
            task.HandleWebRequest("skip", Web("skip", "w1", TuplePayload(d1), "foreign"));
            Assert.Empty(sent);

            // Legitimate prepared + response.
            task.HandleWebRequest("prepared", Web("prepared", "w2", TuplePayload(d1), "panel:101"));
            Assert.Single(sent);
            Assert.Equal("cf6HighwayPrepared", sent[0].Value<string>("action"));
            task.HandleFlashResponse(Reply(sent[0], "playing", "prepared"), null);
            JObject resp = JObject.Parse(Assert.Single(posts));
            Assert.True(resp.Value<bool>("success"));
            Assert.Equal("prepared", resp.Value<string>("cmd"));

            // Disconnect retires d1 and closes panel:101; d2 can open cleanly.
            task.HandleWebRequest("complete", Web("complete", "w3", TuplePayload(d1), "panel:101"));
            JObject late = Reply(sent[1], "finished", "finish");
            task.OnDisconnected();
            Assert.Equal("panel:101", Assert.Single(closed));

            JObject d2 = Data("cf6hw:102");
            Assert.True(task.Reserve(d2));
            Assert.True(task.Bind("panel:102", d2.ToString()));

            // Stale finish reply for d1 must not close d2.
            task.HandleFlashResponse(late, null);
            Assert.Single(closed);
            Assert.True(task.CanOpen(d2.ToString()));
        }

        [Fact]
        public void As2InitiatedExpiryTombstonesSessionAndClosesActivePanel()
        {
            var closed = new List<string>();
            using var task = new Cf6HighwayTask(() => true, s => true);
            task.SetPostToWeb(s => { }, null, closed.Add);

            JObject d = Data("cf6hw:200");
            Assert.True(task.Reserve(d));
            Assert.True(task.Bind("panel:200", d.ToString()));

            var expired = new JObject
            {
                ["v"] = 1,
                ["callId"] = 0,
                ["sessionId"] = "cf6hw:200",
                ["slot"] = "bookrun_cf6_test",
                ["sceneId"] = "scene:a07",
                ["routeId"] = "historical",
                ["panelInstanceId"] = "panel:200",
                ["operation"] = "finish",
                ["success"] = true,
                ["phase"] = "expired",
                ["error"] = "scene_teardown"
            };
            task.HandleFlashResponse(expired, null);
            Assert.Equal("panel:200", Assert.Single(closed));
            Assert.False(task.Reserve(d));
        }

        [Fact]
        public void HostClosedAndDocumentInvalidatedNotifyFlashOnce()
        {
            var sent = new List<JObject>();
            using var task = new Cf6HighwayTask(
                () => true,
                s => { sent.Add(JObject.Parse(s.TrimEnd('\0'))); return true; });
            task.SetPostToWeb(s => { }, null, s => { });

            JObject d1 = Data("cf6hw:301");
            Assert.True(task.Reserve(d1));
            Assert.True(task.Bind("panel:301", d1.ToString()));
            task.OnHostClosed("panel:301");
            task.OnHostClosed("panel:301"); // Duplicate is a no-op.
            JObject closedCmd = Assert.Single(sent);
            Assert.Equal("closed", closedCmd.Value<string>("reason"));

            JObject d2 = Data("cf6hw:302");
            Assert.True(task.Reserve(d2));
            Assert.True(task.Bind("panel:302", d2.ToString()));
            task.OnDocumentInvalidated();
            task.OnDocumentInvalidated(); // Duplicate is a no-op.
            Assert.Equal(2, sent.Count);
            Assert.Equal("failed", sent[1].Value<string>("reason"));
        }

        [Fact]
        public void GenericWebTaskBridgeCannotForgeCf6HighwayAuthority()
        {
            Assert.False(WebOverlayForm.IsWebTaskRouterIngressAllowed("cf6_highway_response"));
            Assert.False(TaskRegistry.IsHttpCallable("cf6_highway_response"));
        }
    }
}
