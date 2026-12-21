using System;
using System.Text.RegularExpressions;
using CF7Launcher.AgentRuntime.Security;
using CF7Launcher.Diagnostic;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Guardian
{
    public partial class WebOverlayForm
    {
        // One authored pickup. No path, arbitrary URL or continuation can come from the page.
        internal const string FilmPanel = "stage-film";
        internal static bool ValidFilmRequest(JObject request)
        {
            if (request?.Count != 4 || !HasExactStringValue(request["panel"], FilmPanel)
                || !HasExactStringValue(request["source"], "stage_pickup")
                || !(request["initData"] is JObject data) || !JToken.DeepEquals(data["v"], new JValue(1))
                || data["presentationId"]?.Type != JTokenType.String || data["sceneId"]?.Type != JTokenType.String
                || !Regex.IsMatch((string)data["presentationId"], @"\Afilm:[1-9][0-9]{0,14}\z")
                || !Regex.IsMatch((string)data["sceneId"], @"\Ani\.scene\.[1-9][0-9]{0,14}\.-?[0-9]{1,15}\z")) return false;
            if (HasExactStringValue(request["cmd"], "cancel")) return data.Count == 3;
            return HasExactStringValue(request["cmd"], "open") && data.Count == 6
                && HasExactStringValue(data["film"], "frontline-record")
                && FilmInteger(data["volume"], 0, 100) && FilmInteger(data["keyCode"], 1, 255);
        }

        private static bool FilmInteger(JToken token, int low, int high) =>
            token?.Type == JTokenType.Integer && int.TryParse(token.ToString(), out int value)
            && value >= low && value <= high;

        private sealed class StageFilm
        {
            internal readonly string Instance = OpaqueIdGenerator.Create("panel");
            internal readonly System.Windows.Forms.Timer Watch = new() { Interval = 500 };
            internal readonly JObject Data;
            internal readonly int Connection;
            internal readonly long Requested;
            internal bool Bound, Presented, Closing;
            internal string End;
            internal int SkipKey;
            internal StageFilm(JObject data, int connection, long requested)
            { Data = data; Connection = connection; Requested = requested; }
        }

        // State below is confined to the overlay UI thread. The socket thread only acknowledges dispatch.
        private StageFilm _stageFilm;
        private int _lastFilmConnection;
        private long _lastFilmSequence;

        internal string RequestStageFilm(JObject request)
        {
            const string rejected = "{\"success\":false,\"accepted\":false}";
            if (!ValidFilmRequest(request) || _socketServer == null || _disposed
                || !_socketServer.TryGetReadyGeneration(out int connection)) return rejected;
            var data = (JObject)request["initData"].DeepClone();
            bool cancel = (string)request["cmd"] == "cancel";
            long requested = Environment.TickCount64;
            try { BeginInvoke((Action)(() => DispatchStageFilm(data, connection, requested, cancel))); }
            catch (InvalidOperationException) { return rejected; }
            return new JObject { ["success"]=true, ["accepted"]=true, ["bound"]=false,
                ["presentationId"]=data["presentationId"], ["sceneId"]=data["sceneId"] }.ToString(Formatting.None);
        }

        private bool FilmConnected(int connection) => !_disposed && _socketServer != null
            && _socketServer.TryGetReadyGeneration(out int live) && live == connection;

        private void DispatchStageFilm(JObject data, int connection, long requested, bool cancel)
        {
            if (!FilmConnected(connection)) return;
            long sequence = long.Parse(((string)data["presentationId"]).Substring(5), System.Globalization.CultureInfo.InvariantCulture);
            var current = _stageFilm;
            if (_lastFilmConnection != connection) { _lastFilmConnection = connection; _lastFilmSequence = 0; }
            if (cancel)
            {
                _lastFilmSequence = Math.Max(_lastFilmSequence, sequence);
                if (current?.Connection == connection
                    && JToken.DeepEquals(data["presentationId"],current.Data["presentationId"])
                    && JToken.DeepEquals(data["sceneId"],current.Data["sceneId"]))
                    CloseStageFilm(current,"cancel",0);
                return;
            }
            if (sequence <= _lastFilmSequence) return;
            _lastFilmSequence = sequence;
            var film = new StageFilm(data, connection, requested);
            if (current != null || _panelHost == null || !CanAcceptPanelDocumentMessages
                || Environment.TickCount64 - requested >= 5000)
            { FinishStageFilm(film, "unavailable"); return; }

            _stageFilm = film;
            film.Watch.Tick += (_, _) => {
                if (_stageFilm != film || film.Closing) return;
                long elapsed = Environment.TickCount64 - film.Requested;
                if (film.End != null || !FilmConnected(connection) || !CanAcceptPanelDocumentMessages
                    || elapsed >= (film.Presented ? 42000 : 12000))
                    CloseStageFilm(film, film.End ?? "interrupted", film.SkipKey);
            };
            film.Watch.Start();
            bool queued = _panelHost.TryOpenTrackedPanel(FilmPanel, data.ToString(Formatting.None), film.Instance,
                () => _stageFilm == film && film.End == null && FilmConnected(connection)
                    && CanAcceptPanelDocumentMessages && Environment.TickCount64 - requested < 5000,
                outcome => {
                    if (_stageFilm != film) return;
                    if (outcome != PanelHostController.TrackedOpenOutcome.OpenPosted)
                        FinishStageFilm(film, "open_failed");
                    else if (film.End != null) CloseStageFilm(film,film.End,film.SkipKey);
                });
            if (!queued && _stageFilm == film) FinishStageFilm(film, "busy");
        }

        private void ObserveStageFilmPanel(string name, string instance)
        {
            var film = _stageFilm;
            if (film == null) return;
            if (name == FilmPanel && instance == film.Instance) film.Bound = true;
            else if (film.Bound) FinishStageFilm(film, film.End ?? "detached");
        }

        internal static bool ValidateFilmEvent(JObject msg, JObject data, string instance)
        {
            if (!HasExactPanelOwnerBinding(msg, FilmPanel, FilmPanel, instance)
                || !HasExactStringValue(msg["type"],"panel")) return false;
            // The common lazy-loader can cancel before any film script was run.
            if (HasExactStringValue(msg["cmd"],"close")) return msg.Count == 4;
            if (data == null || msg.Count != 7 || !HasExactStringValue(msg["cmd"],"filmEvent")
                || !JToken.DeepEquals(msg["presentationId"], data["presentationId"])
                || !FilmInteger(msg["keyCode"],0,255) || msg["reason"]?.Type != JTokenType.String) return false;
            int key = (int)msg["keyCode"];
            string reason = (string)msg["reason"];
            if (reason == "skip") return key == 0 || key == 13 || key == 27 || key == (int)data["keyCode"];
            return key == 0 && (reason == "presented" || reason == "ended" || reason == "failed");
        }

        private void HandleStageFilmMessage(JObject msg)
        {
            var film = _stageFilm;
            if (film == null || film.End != null || !film.Bound || !HasExactActivePanelOwnerBinding(msg, FilmPanel)
                || !ValidateFilmEvent(msg,film.Data,film.Instance)) return;
            var reason = (string)msg["reason"] ?? "cancel";
            if (reason == "presented")
            {
                if (!film.Presented) LogManager.Log("event=stage_film_presented film=frontline-record runtime=swf2es-avm2 delayMs="
                    + (Environment.TickCount64-film.Requested));
                film.Presented = true;
                return;
            }
            if (reason == "ended" && !film.Presented) reason = "failed";
            CloseStageFilm(film,reason,(int?)msg["keyCode"] ?? 0);
        }

        private void CloseStageFilm(StageFilm film, string reason, int key)
        {
            if (_stageFilm != film || film.Closing) return;
            if (film.End == null) { film.End=reason; film.SkipKey=key; }
            if (!film.Bound) return; // queued opens recheck End before touching pause or the DOM
            film.Closing = true;
            if (!_panelHost.TryClosePanelExact(FilmPanel,film.Instance,true,
                () => _stageFilm == film && film.Bound,
                () => CommitAcceptedPanelCloseEffects(FilmPanel,false,false),
                closed => { if (_stageFilm == film) film.Closing=false; }))
                film.Closing=false;
        }

        private void FinishStageFilm(StageFilm film, string reason)
        {
            film.Watch.Dispose();
            if (_stageFilm == film) _stageFilm = null;
            LogManager.Log("event=stage_film_closed film=frontline-record reason=" + reason
                + " elapsedMs=" + (Environment.TickCount64-film.Requested));
            var cmd = new JObject { ["task"]="cmd", ["action"]="stageFilmClosed",
                ["presentationId"]=film.Data["presentationId"], ["sceneId"]=film.Data["sceneId"],
                ["reason"]=reason, ["keyCode"]=film.SkipKey };
            _socketServer?.TrySendIfGen(cmd.ToString(Formatting.None) + "\0",film.Connection);
        }
    }
}
