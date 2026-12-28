using System;
using System.Threading;
using System.Diagnostics;
using CF7Launcher.Diagnostic;
using CF7Launcher.Bus;
using CF7Launcher.Guardian;
using CF7Launcher.Guardian.Hud;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Tasks
{
    public interface IStageOutcomePresenter
    {
        event Action<string, string, int> IntentRequested;
        void SetReady();
        void ApplyState(StageOutcomeState state);
        void ResetState();
    }

    public interface IStageReturnPresenter
    {
        event Action<string, int, string, string> ReturnRequested;
    }

    public interface IStageOutcomeIntentFeedback
    {
        void OnIntentSendFailed(string intent, string runId, int expectedRevision);
    }

    /// <summary>
    /// StageRunSession → 常驻 HUD 条件状态槽的严格只读桥，以及原生按钮 → AS2 cmd 的意图桥。
    /// 不在 Host 内判定复活、扣币、转场或奖励终态。
    /// </summary>
    public sealed class StageOutcomeTask : IDisposable
    {
        private readonly XmlSocketServer _socket;
        private readonly Func<string, bool> _trySend;
        private readonly IStageOutcomePresenter _presenter;
        private long _intentSequence;
        private bool _disposed;

        public StageOutcomeTask(
            XmlSocketServer socket, IStageOutcomePresenter presenter)
            : this(socket, null, presenter)
        {
        }

        internal StageOutcomeTask(
            Func<string, bool> trySend, IStageOutcomePresenter presenter)
            : this(null, trySend, presenter)
        {
        }

        private StageOutcomeTask(
            XmlSocketServer socket,
            Func<string, bool> trySend,
            IStageOutcomePresenter presenter)
        {
            _socket = socket;
            _trySend = trySend ?? delegate { return false; };
            _presenter = presenter ?? throw new ArgumentNullException("presenter");
            _presenter.IntentRequested += OnIntentRequested;
            if (_presenter is IStageReturnPresenter returns) returns.ReturnRequested += OnReturnRequested;
            if (_socket != null)
            {
                _socket.OnClientReady += OnClientReady;
                _socket.OnClientDisconnected += HandleTransportDisconnected;
            }
        }

        public string Handle(JObject message)
        {
            if (_disposed) return null;
            StageOutcomeState state;
            string error;
            if (!StageOutcomeState.TryParseMessage(message, out state, out error))
            {
                LogManager.Log("event=stage_outcome_rejected reason=" + error);
                return null;
            }
            if (FocusTrace.Enabled) FocusTrace.Record("state.received", state);
            _presenter.ApplyState(state);
            return null;
        }

        public void SetReady()
        {
            if (_disposed) return;
            _presenter.SetReady();
            SendSync();
        }

        internal void RequestAuthoritativeSync(string syncId)
        {
            if (_disposed) return;
            SendSync(syncId);
        }

        internal void OnClientReady()
        {
            if (FocusTrace.Enabled) FocusTrace.Record("as2.transport_ready");
            if (_disposed) return;
            // 向仅认识 v4 的旧脚本保留内嵌交付和重连同步能力。新版按相同连接顺序升级到 v5。
            TrySend(new JObject { ["task"]="cmd", ["action"]="stageOutcomeSync", ["v"]=4 });
            SendSync();
        }

        internal void HandleTransportDisconnected()
        {
            if (_disposed) return;
            if (FocusTrace.Enabled) FocusTrace.Record("as2.transport_disconnected");
            _presenter.ResetState();
        }

        private void SendSync(string syncId = null)
        {
            if (FocusTrace.Enabled)
            {
                JObject observation = new JObject {
                    ["task"] = "cmd", ["action"] = "stageOutcomeObserve",
                    ["v"] = FocusTrace.IsRolling ? 2 : 1, ["session"] = FocusTrace.Session };
                if (FocusTrace.IsRolling) observation["mode"] = "rolling";
                bool observationSent = TrySend(observation);
                FocusTrace.Record("as2.observe_send", new { sent = observationSent,
                    version = (int)observation["v"], mode = (string)observation["mode"] ?? "bounded" });
            }
            JObject command = new JObject
            {
                ["task"] = "cmd",
                ["action"] = "stageOutcomeSync",
                ["v"] = 5
            };
            if (!string.IsNullOrEmpty(syncId)) command["syncId"] = syncId;
            // 旧 v5 仍可识别第一条完整请求。子图只在普通握手时升级，关联查询只核对决策。
            if (TrySend(command) && string.IsNullOrEmpty(syncId) && _presenter is IStageObjectiveSink)
            {
                command["stageLocation"] = true;
                TrySend(command);
            }
        }

        private void OnIntentRequested(
            string intent, string runId, int expectedRevision)
        {
            if (_disposed || !IsIntent(intent)
                    || string.IsNullOrEmpty(runId) || expectedRevision < 1)
                return;
            long sequence = Interlocked.Increment(ref _intentSequence);
            string intentId = "host." + sequence + "." + Guid.NewGuid().ToString("N");
            JObject command = new JObject
            {
                ["task"] = "cmd",
                ["action"] = "stageOutcomeAction",
                ["v"] = intent == "refresh_return" ? 3 : 2,
                ["runId"] = runId,
                ["expectedRevision"] = expectedRevision,
                ["intent"] = intent,
                ["intentId"] = intentId
            };
            long started = FocusTrace.Enabled ? Stopwatch.GetTimestamp() : 0;
            if (FocusTrace.Enabled) FocusTrace.Record("intent.created", new { intentId, intent, runId, expectedRevision });
            bool sent = TrySend(command, out bool uncertain);
            if (!sent && !uncertain)
                (_presenter as IStageOutcomeIntentFeedback)?.OnIntentSendFailed(intent, runId, expectedRevision);
            if (started != 0) FocusTrace.Record("intent.send_result", new { intentId, sent,
                elapsedMs = (Stopwatch.GetTimestamp() - started) * 1000.0 / Stopwatch.Frequency,
                proof = "local_socket_write_only" });
        }

        private bool TrySend(JObject command) => TrySend(command, out _);

        private bool TrySend(JObject command, out bool uncertain)
        {
            bool sent = false;
            uncertain = false;
            try
            {
                string wire = command.ToString(Formatting.None) + "\0";
                if (_socket != null)
                {
                    sent = _socket.TrySend(wire, out bool writeStarted);
                    uncertain = !sent && writeStarted;
                }
                else sent = _trySend(wire);
            }
            catch (Exception ex)
            {
                uncertain = true;
                LogManager.Log("event=stage_outcome_send_failed type="
                    + ex.GetType().Name);
            }
            if (!sent)
                LogManager.Log("event=stage_outcome_send_failed type=" + (uncertain ? "delivery_unknown" : "not_sent"));
            return sent;
        }

        private void OnReturnRequested(string runId, int expectedRevision, string token, string choiceId)
        {
            if (_disposed || string.IsNullOrEmpty(runId) || expectedRevision < 1
                || string.IsNullOrEmpty(token) || string.IsNullOrEmpty(choiceId)) return;
            string intentId = "host." + Interlocked.Increment(ref _intentSequence) + "." + Guid.NewGuid().ToString("N");
            bool sent = TrySend(new JObject {
                ["task"] = "cmd", ["action"] = "stageOutcomeAction", ["v"] = 3,
                ["runId"] = runId, ["expectedRevision"] = expectedRevision,
                ["intent"] = "confirm_return", ["intentId"] = intentId,
                ["choicesToken"] = token, ["choiceId"] = choiceId
            }, out bool uncertain);
            if (!sent && !uncertain)
                (_presenter as IStageOutcomeIntentFeedback)?.OnIntentSendFailed("confirm_return", runId, expectedRevision);
        }

        private static bool IsIntent(string intent)
        {
            return intent == "revive" || intent == "return_base"
                || intent == "select_return" || intent == "refresh_return"
                || intent == "resume_rewards";
        }

        public void Dispose()
        {
            if (_disposed) return;
            _disposed = true;
            if (_socket != null)
            {
                _socket.OnClientReady -= OnClientReady;
                _socket.OnClientDisconnected -= HandleTransportDisconnected;
            }
            _presenter.IntentRequested -= OnIntentRequested;
            if (_presenter is IStageReturnPresenter returns) returns.ReturnRequested -= OnReturnRequested;
        }
    }
}
