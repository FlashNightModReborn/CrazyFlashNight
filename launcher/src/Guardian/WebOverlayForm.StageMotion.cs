using System;
using System.Text.RegularExpressions;
using CF7Launcher.AgentRuntime.Security;
using CF7Launcher.Diagnostic;
using CF7Launcher.Guardian.Hud;
using Microsoft.Web.WebView2.Core;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Guardian
{
    public partial class WebOverlayForm
    {
        // Shares the existing overlay document without opening a panel or activating
        // the WebView. Stage motion sits above the gameplay HUD and dialogue.
        internal StageMotionWidget MotionLayer;
        internal static int MotionFrames(string key) => key switch {
            "movie_avp_1_14" => 210,
            "movie_avp_1_3" => 171,
            "movie_avp_1_5" => 239,
            "movie_avp_1_7" => 344,
            "movie_gk_11_4" => 191,
            "movie_gk_15_5" => 169,
            "movie_gk_17_1" => 156,
            "movie_gk_1_1" => 214,
            "movie_gk_21_4" => 163,
            "movie_gk_21_5" => 96,
            "movie_gk_22_5" => 143,
            "movie_gk_24_1" => 170,
            "movie_gk_8_2" => 147,
            "movie_gk_9_4" => 109,
            "故障转场" => 19,
            "电子战过场" => 102,
            _ => 0
        };
        // Budget from admission. Per-frame stall detection remains independent.
        internal static int MotionBudgetMs(int frames) => 5000 + (int)Math.Ceiling(frames * 1000.0 / 30);
        internal static bool ValidMotionRequest(JObject request)
        {
            if (request?.Count != 4 || !HasExactStringValue(request["panel"],"stage-motion")
                || !HasExactStringValue(request["source"],"stage_cutscene")
                || !(request["initData"] is JObject data) || !JToken.DeepEquals(data["v"],new JValue(2))
                || data["presentationId"]?.Type != JTokenType.String || data["sceneId"]?.Type != JTokenType.String
                || !Regex.IsMatch((string)data["presentationId"],@"\Amotion:[1-9][0-9]{0,14}\z")
                || !Regex.IsMatch((string)data["sceneId"],@"\Ani\.scene\.[1-9][0-9]{0,14}\.-?[0-9]{1,15}\z")) return false;
            if (HasExactStringValue(request["cmd"],"cancel")) return data.Count == 3;
            if (HasExactStringValue(request["cmd"],"hint"))
                return data.Count == 4 && data["hint"]?.Type == JTokenType.String
                    && Regex.IsMatch((string)data["hint"],@"\A[^\p{C}\p{Zl}\p{Zp}]{0,96}\z");
            return HasExactStringValue(request["cmd"],"open") && data.Count == 7
                && data["shadow"]?.Type == JTokenType.Boolean
                && (!(bool)data["shadow"] || HasExactStringValue(data["movie"],"movie_gk_11_4"))
                && data["movie"]?.Type == JTokenType.String && MotionFrames((string)data["movie"]) > 0
                && FilmInteger(data["volume"],0,100) && data["paused"]?.Type == JTokenType.Boolean
                && ((bool)data["paused"] || HasExactStringValue(data["movie"],"故障转场"));
        }

        private sealed class Motion
        {
            internal readonly string Instance = OpaqueIdGenerator.Create("motion");
            internal readonly System.Windows.Forms.Timer Timer = new() { Interval = 12 };
            internal readonly JObject Data;
            internal readonly int Connection, Total;
            internal readonly long Requested, Order;
            internal bool Bound, WakeChecked, WokeController, PaintReported;
            internal CoreWebView2SharedBuffer Buffer;
            internal long Start, Received;
            internal int Frames, Last, Pending=1, FocusFrames;
            internal Motion(JObject data,int connection,long requested,long order)
            {
                Data=data;
                Connection=connection;
                Requested=requested;
                Order=order;
                Total=MotionFrames((string)data["movie"]);
            }
        }
        private Motion _motion;
        private int _motionConnection;
        private long _motionSequence, _bufferOrder;

        internal string RequestStageMotion(JObject request)
        {
            const string rejected = "{\"success\":false,\"accepted\":false}";
            if (!ValidMotionRequest(request) || _socketServer == null || _disposed || MotionLayer == null
                || !_socketServer.TryGetReadyGeneration(out int generation)) return rejected;
            long requested=Environment.TickCount64;
            var data=(JObject)request["initData"].DeepClone();
            string command=(string)request["cmd"];
            try { BeginInvoke((Action)(() => DispatchMotion(data,generation,requested,command))); }
            catch (InvalidOperationException) { return rejected; }
            return new JObject { ["success"]=true, ["accepted"]=true, ["presentationId"]=data["presentationId"],
                ["sceneId"]=data["sceneId"] }.ToString(Formatting.None);
        }

        private void DispatchMotion(JObject data,int generation,long requested,string command)
        {
            if (!FilmConnected(generation)) return;
            long seq=long.Parse(((string)data["presentationId"]).Substring(7),System.Globalization.CultureInfo.InvariantCulture);
            if (_motionConnection != generation) { _motionConnection=generation; _motionSequence=0; }
            if (command != "open") {
                bool current = _motion?.Connection == generation && JToken.DeepEquals(data["sceneId"],_motion.Data["sceneId"])
                    && JToken.DeepEquals(data["presentationId"],_motion.Data["presentationId"]);
                if (command == "cancel") {
                    _motionSequence=Math.Max(_motionSequence,seq);
                    if (current) EndMotion("cancel");
                } else if (current && (bool)_motion.Data["paused"]) {
                    MotionLayer.SetHint((string)data["hint"]);
                }
                return;
            }
            if (seq<=_motionSequence) return;
            _motionSequence=seq;
            if (_motion != null) EndMotion("replaced");
            var s = _motion = new Motion(data,generation,requested,++_bufferOrder);
            if (!CanAcceptPanelDocumentMessages || _panelMode || Environment.TickCount64-requested>2500)
            { EndMotion("unavailable"); return; }
            try {
                bool avp=((string)data["movie"]).StartsWith("movie_avp_",StringComparison.Ordinal);
                MotionLayer.Begin(s.Instance,(bool)data["paused"],avp ? () => SendAvpClick(s) : null);
                var core=_webView.CoreWebView2;
                s.Buffer=core.Environment.CreateSharedBuffer(StageMotionWidget.Bytes);
                var init=new JObject { ["type"]="stageMotion",["instance"]=s.Instance,["order"]=s.Order,
                    ["movie"]=data["movie"],["volume"]=data["volume"],["shadow"]=data["shadow"] };
                core.PostSharedBufferToScript(s.Buffer,CoreWebView2SharedBufferAccess.ReadWrite,init.ToString(Formatting.None));
                s.Timer.Tick += (_,_) => TickMotion(s);
                s.Timer.Start();
            } catch (Exception e) { LogManager.Log("[StageMotion] init "+e.Message); EndMotion("unavailable"); }
        }

        private void SendAvpClick(Motion s)
        {
            if (_motion!=s || s.Frames==0 || _panelMode || !FilmConnected(s.Connection)) return;
            var cmd=new JObject { ["task"]="cmd",["action"]="stageMotionClick",
                ["presentationId"]=s.Data["presentationId"],["sceneId"]=s.Data["sceneId"] };
            _socketServer.TrySendIfGen(cmd.ToString(Formatting.None)+"\0",s.Connection);
        }

        private void PostMotion(Motion s,string kind,int target=0)
        {
            _webView.CoreWebView2.PostWebMessageAsJson(new JObject { ["type"]="stageMotion",["event"]=kind,
                ["instance"]=s.Instance,["order"]=s.Order,["target"]=target }.ToString(Formatting.None));
        }

        // If the hidden document is slow to respond, briefly resume the existing
        // browser controller behind its hidden parent. Never show the HWND, move
        // focus or interfere with a real panel's own visibility transaction.
        internal static bool MayWakeMotion(bool idle,bool panel,bool parentVisible,bool controllerVisible)
            => idle && !panel && !parentVisible && !controllerVisible;

        private void CheckMotionStartup(Motion s)
        {
            s.WakeChecked=true;
            try {
                var controller=TryGetWebViewController();
                if (controller==null || !IsHandleCreated || !MayWakeMotion(_frozenForIdle,_panelMode,
                    FocusWindowSnapshot.IsWindowVisible(Handle),controller.IsVisible)) return;
                controller.IsVisible=true;
                s.WokeController=true;
            } catch (Exception e) { LogManager.Log("[StageMotion] wake "+e.GetType().Name); }
        }

        // Present fills the bitmap. Only a subsequent HUD paint can release entry dialogue.
        internal static JObject TakeMotionPaintReceipt(JObject data, int frames, bool contentPainted, ref bool reported)
        {
            if (reported || frames < 1 || !contentPainted || !(bool)data["paused"]) return null;
            reported = true;
            return new JObject { ["task"]="cmd", ["action"]="stageMotionPresented",
                ["presentationId"]=data["presentationId"], ["sceneId"]=data["sceneId"] };
        }

        private void TickMotion(Motion s)
        {
            if (_motion!=s) return;
            long now=Environment.TickCount64;
            if (!FilmConnected(s.Connection) || !CanAcceptPanelDocumentMessages || _panelMode
                || now-s.Requested >= MotionBudgetMs(s.Total) || (s.Frames==0 ? now-s.Requested : now-s.Received)>3500)
            { EndMotion(s.Frames==0 ? "unavailable" : "interrupted"); return; }
            if (s.Frames==0 && !s.WakeChecked && now-s.Requested>=650) CheckMotionStartup(s);
            var receipt=TakeMotionPaintReceipt(s.Data,s.Frames,MotionLayer.ContentPainted,ref s.PaintReported);
            if (receipt!=null) {
                bool sent=_socketServer.TrySendIfGen(receipt.ToString(Formatting.None)+"\0",s.Connection);
                LogManager.Log("event=stage_motion_painted movie="+s.Data["movie"]+" scene="+s.Data["sceneId"]
                    +" id="+s.Data["presentationId"]+" paints="+MotionLayer.Paints+" sent="+sent);
            }
            if (s.Pending!=0) return;
            int target=Math.Min(s.Total,1+(int)((now-s.Start)*30/1000));
            if (target<=s.Last) return;
            s.Pending=target;
            try { PostMotion(s,"tick",target); }
            catch (Exception) { EndMotion("interrupted"); }
        }

        internal static bool ValidMotionBound(JObject msg,string instance) =>
            msg?.Count==5 && HasExactStringValue(msg["type"],"stageMotion")
            && HasExactStringValue(msg["instance"],instance) && HasExactStringValue(msg["event"],"bound")
            && FilmInteger(msg["frame"],0,0) && HasExactStringValue(msg["error"],"");

        internal static bool ValidMotionFrame(JObject msg,string instance,int pending,int total)
        {
            return pending>0 && pending<=total && msg?.Count==5 && HasExactStringValue(msg["type"],"stageMotion")
                && HasExactStringValue(msg["instance"],instance) && FilmInteger(msg["frame"],pending,pending)
                && HasExactStringValue(msg["event"],pending==total ? "ended":"frame")
                && HasExactStringValue(msg["error"],"");
        }

        private void ReceiveMotion(JObject msg)
        {
            var s=_motion;
            if (s==null || !HasExactStringValue(msg["instance"],s.Instance) || !FilmConnected(s.Connection)) return;
            if (HasExactStringValue(msg["event"],"failed") || HasExactStringValue(msg["event"],"blocked")) {
                string detail=Regex.Replace(msg["error"]?.ToString() ?? "",@"[^\w ._-]","?");
                LogManager.Log("[StageMotion] "+msg["event"]+" "+detail.Substring(0,Math.Min(96,detail.Length)));
                EndMotion(s.Frames==0 ? "unavailable":"interrupted");
                return;
            }
            // Receiving a delayed shared buffer does not authorize starting sound or
            // advancing a timeline. Only the live, matching request can grant play.
            if (!s.Bound) {
                if (!ValidMotionBound(msg,s.Instance)) return;
                if (_panelMode || Environment.TickCount64-s.Requested>=3500) { EndMotion("unavailable"); return; }
                s.Bound=true;
                try { PostMotion(s,"play"); }
                catch (Exception) { EndMotion("unavailable"); }
                return;
            }
            if (!ValidMotionFrame(msg,s.Instance,s.Pending,s.Total)) return;
            if (s.Pending==s.Total) { EndMotion("ended"); return; }
            try {
                using (var stream=s.Buffer.OpenStream()) MotionLayer.Present(stream);
                if (_webView.ContainsFocus) s.FocusFrames++;
                s.Last=s.Pending;
                s.Pending=0;
                s.Received=Environment.TickCount64;
                if (++s.Frames==1) {
                    s.Start=s.Received;
                    LogManager.Log("event=stage_motion_presented movie="+s.Data["movie"]+" delayMs="+(s.Start-s.Requested)
                        +" paused="+s.Data["paused"]+" shadow="+s.Data["shadow"]+" panel="+_panelMode+" webFocus="+_webView.ContainsFocus);
                }
                // Only the Forms timer requests the next frame. Chaining another
                // WebView reply here can starve the compositor's WM_TIMER while
                // the posted HUD paint is slower than the 30 Hz timeline.
            } catch (Exception e) {
                LogManager.Log("[StageMotion] frame "+e.Message);
                EndMotion(s.Frames==0 ? "unavailable":"interrupted");
            }
        }

        private void EndMotion(string reason)
        {
            var s=_motion;
            if (s==null) return;
            _motion=null;
            s.Timer.Dispose();
            if (s.WokeController && !_panelMode && _frozenForIdle)
                SetWebViewControllerVisible(false,"motion_retired");
            try { if (s.Buffer!=null) PostMotion(s,"stop"); }
            catch (Exception) { /* document was torn down */ }
            s.Buffer?.Dispose();
            LogManager.Log("event=stage_motion_closed movie="+s.Data["movie"]+" reason="+reason+" received="+s.Frames
                +" paints="+(s.Frames>0 ? MotionLayer.Paints : 0)+" mixedAlpha="+(s.Frames>0 && MotionLayer.MixedAlpha)
                +" bound="+s.Bound+" wake="+s.WokeController+" hintShown="+MotionLayer?.HintShown+" webFocusFrames="+s.FocusFrames+" last="+s.Last+" elapsedMs="+(Environment.TickCount64-s.Requested));
            MotionLayer?.Dispose();
            var cmd=new JObject { ["task"]="cmd",["action"]="stageMotionClosed",
                ["presentationId"]=s.Data["presentationId"],["sceneId"]=s.Data["sceneId"],["reason"]=reason };
            _socketServer?.TrySendIfGen(cmd.ToString(Formatting.None)+"\0",s.Connection);
        }
    }
}
