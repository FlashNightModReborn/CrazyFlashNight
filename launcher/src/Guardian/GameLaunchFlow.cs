// P3b Phase 1f: 启动状态机骨架
//
// 状态转换（详见 plan compressed-floating-nebula.md §Phase 1f）：
//   Idle → Spawning → WaitingConnect → WaitingHandshake → Embedding → WaitingGameReady → Ready
//                                                                                     → Error
// 其他：Resetting（Reset 流程）
//
// 骨架阶段：TransitionTo* 方法存在但主要为 SetState + log；具体触发 processManager.Start /
// windowManager.EmbedFlashWindow 等代码在 11b-α 迁入（Phase 1i 改动归属表）。

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using CF7Launcher.Audio;
using CF7Launcher.Bus;
using CF7Launcher.Diagnostic;
using CF7Launcher.Guardian.Hud;
using CF7Launcher.Save;
using CF7Launcher.AgentRuntime.TrustedRunner;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Guardian
{
    public partial class GameLaunchFlow
    {
        public enum State
        {
            Idle,
            Spawning,
            WaitingConnect,
            WaitingHandshake,
            // Phase D: prewarm 模式下 handshake 已到达但 user 未选槽, held callback 等 StartGame 消费.
            PrewarmHandshakeHeld,
            Embedding,
            // C2-β: SolResolver 决议 Repairable 时 OnEmbedResult 进入此态. 不武装 timer,
            // bootstrap_ready 提前到达只 cache 不 transition. 用户在 BootstrapPanel 修复卡片
            // 上点 apply / force 后, RepairCommandHandler 调 PushRepairResolved → 锁内
            // SetState(WaitingGameReady) + 如果 _cachedReady 命中立即 TransitionToReady,
            // 锁外推 task=repair_resolved 给 AS2.
            //   即便 AS2 端 (旧 asLoader) 不识别 saveDecision="repairable" 即刻 send
            //   bootstrap_ready, launcher 端这层 gate 也确保用户决策完成前游戏不会进 Ready.
            RepairPending,
            WaitingGameReady,
            Ready,
            Error,
            Resetting
        }

        internal sealed class AgentRuntimeLaunchSnapshot
        {
            internal AgentRuntimeLaunchSnapshot(
                State state,
                string attemptId,
                string slot,
                Process flashProcess,
                string saveSignature)
            {
                LaunchState = state;
                AttemptId = attemptId;
                Slot = slot;
                FlashProcess = flashProcess;
                SaveSignature = saveSignature;
            }

            public State LaunchState { get; }
            public string AttemptId { get; }
            public string Slot { get; }
            public Process FlashProcess { get; }
            public string SaveSignature { get; }
        }

        // ==================== 依赖注入 ====================
        private readonly XmlSocketServer _socketServer;
        private readonly MessageRouter _router;
        private readonly ProcessManager _processManager;
        private readonly WindowManager _windowManager;
        private readonly GuardianForm _form;
        // Phase A: BootstrapForm → BootstrapPanel (UserControl 嵌入 GuardianForm)
        private readonly BootstrapPanel _bootstrapPanel;
        private readonly Action _readyWiring;
        private readonly Action _hotkeyGuardSpawn;
        private readonly CF7Launcher.Save.SaveResolutionContext _saveCtx;
        private readonly Action<string> _persistLastPlayedSlot;
        private readonly IFrontdoorBgmLease _frontdoorBgmLease;

        // Phase A Step A3a: RunOnUi 稳定 dispatcher 的 pending action 队列。
        // 句柄未创建 → 入队等 HandleCreated 事件 flush；dispose → drop 队列。
        private readonly Queue<Action> _pendingUiActions = new Queue<Action>();
        private const int PENDING_UI_ACTIONS_MAX = 64;
        private bool _pendingUiHooked;

        // ==================== 状态字段（必须在 _stateLock 内读写，不变式 #19）====================
        private readonly object _stateLock = new object();
        private State _state = State.Idle;
        private string _currentAttemptId;
        // A watchdog may reveal the Flash host, but it is not a title-frame
        // receipt.  Agent Runtime automation may only cross the save-entry
        // gate after this exact-attempt latch is set by the real
        // bootstrap_reveal_ready message.
        private string _acceptedTitleAttemptId;
        private string _pendingSlot;
        private Process _currentFlashProcess;
        private int _passiveLaunchConnection;
        private CancellationTokenSource _passiveEmbeddingCancellation;
        private StartupBootstrapClose? _frontdoorPublication;
        private StartupBootstrapClose? _committedStartupClose;
        private int _timerGen;

        internal readonly record struct StartupBootstrapClose(string AttemptId, Process Flash, uint FlashPid, int Connection,
            CancellationToken EmbedTicket, WindowManager.UnpublishedBootstrapCloseTarget Target, bool Published);

        // per-attempt ready 缓存（attemptId → arrived？）不变式 #8
        private readonly Dictionary<string, int> _cachedReady = new Dictionary<string, int>();

        // Flash zombie 兜底 (socket 断开 10s 后进程仍存活 → ForceExit).
        // 三层防护 (Timer.Dispose 不保证已入队回调不执行, 必须在回调内自校验):
        //   1. _zombieGen: arm 时 ++, callback 快照; gen 错位 = 已被替换/取消, drop
        //   2. attempt 快照: retry 后 _currentAttemptId 变, drop
        //   3. socket business-ready 实时查: 新 generation 已收到首条业务消息后 drop
        private System.Threading.Timer _zombieTimer;
        private int _zombieGen;

        // Waiting 状态超时 (不变式 #17: _timerGen + attempt 双保险).
        // 每次 arm 时快照 (gen, attempt); 触发时 gen 错位或 attempt 错位即 DROP.
        private System.Threading.Timer _waitTimer;
        // A cold developer WebView compiles the main movie before opening its socket.
        private static int WAIT_CONNECT_MS => CF7Launcher.Config.DevSwfBackend.Enabled ? 90000 : 10000;      // Flash 连 socket
        private static int WAIT_HANDSHAKE_MS => CF7Launcher.Config.DevSwfBackend.Enabled ? 45000 : 8000;     // 连上后 bootstrap_handshake 到达
        private static int WAIT_GAME_READY_MS => CF7Launcher.Config.DevSwfBackend.Enabled ? 45000 : 8000;    // embed 完后 bootstrap_ready 到达

        // 存档决议：Phase C protocol v2。StartGame 锁外解析后设置，HandleBootstrapHandshake 响应读取。
        // 每次 StartGame 重置；每次 attempt 一份。
        private CF7Launcher.Save.SolResolveResult _resolvedSave;
        private string _agentRuntimeSaveSignature;

        // ==================== Phase D: prewarm / Reset coalescing 字段 ====================
        // Held handshake callback: prewarm 模式下 handshake 已到达但 user 未选 slot 时 park 这里,
        // StartGame 消费 (normal_flush) 或 deadline/degrade/reset 错误终结 (其余路径) 时 invoke.
        // respond 本身 gen-bound (XmlSocketServer asyncRespond 闭包走 TrySendIfGen), 无需 GameLaunchFlow 管 gen.
        private Action<string> _heldHandshakeCallback;
        private long _heldHandshakeReceivedMs;
        private int _heldHandshakeGeneration;
        // Deterministic transition-order hooks used only by Launcher.Tests.
        internal Action BeforeHeldTransitionFenceForTests;
        internal Action BeforeHeldCallbackSendForTests;

        // Total cold-start allowance. A held AS2 handshake also has its own 45s cap.
        // Timer guard token = _currentAttemptId snapshot (避免 _timerGen 被 SetState 误递增).
        private System.Threading.Timer _prewarmDeadlineTimer;
        private static int PREWARM_DEADLINE_MS => CF7Launcher.Config.DevSwfBackend.Enabled ? 150000 : 45000;

        // Abort latch: deadline/flash_crash/socket_disconnect 任一触发后 → 锁内立即拉,
        // 阻止 "worker 尚未跑 Reset 前 user 点 play 走 held consume" 的竞态.
        // Reset 最终 SetState(Idle) 前的独立锁块里清除.
        private bool _prewarmAborting;

        // Session-level latch: 一次 launcher 生命周期最多 Prewarm 一次 (Decision #4 冷启动仅一次).
        // 任何路径 (Reset/Error/ForceExit) 都**不**清除; bootstrap.html reload 多发 ready 时靠它挡.
        private bool _prewarmTriggered;

        // ==================== Phase D Step D11-R: Reset in-flight guard + pending queue ====================
        // 并发 Reset 调用 (OnFormClosing user_close / cancel_launch / prewarm_deadline /
        // DegradePrewarmFailureLocked / Retry / user_edit_*) 走这条协议:
        //   - 第一个入场者拿 ownership, 置 _resetInFlight=true, SetState(Resetting), 起 worker
        //   - 后续入场者只追加 onIdle 到队列, 不重复 SetState/启 worker; 等第一个 worker 推到 Idle 时统一 flush
        //   - Idle 态直接入场 → 快路径 flush 队列立即返回 (幂等)
        private readonly List<Action> _pendingIdleCallbacks = new List<Action>();
        private bool _resetInFlight;

        // ==================== Phase 2b-ext: Defer reveal (panel swap 延后) ====================
        // 设计动机: state=Ready 触发点是 Flash 窗口 embed 成功 (Win32 层面), 但 Flash 内部 asset
        // 加载 / AS2 init / 封面帧渲染还要几百 ms 到 1s+. panel swap 立刻做会让用户看到 Flash 自己的
        // 加载画面闪一下. 改为双信号 gate:
        //   _revealWaitingJs     — 前端告知 "我还在播片头" (start_game 带 deferReveal:true 时 set)
        //   _revealWaitingFlash  — 等 Flash 帧 81 "封面" 发 bootstrap_reveal_ready (始终 set 当 require 时)
        // TryPerformRevealLocked: 两个 flag 都清才执行 DoPerformReveal (panel swap + hotkey + ready wiring).
        // 看门狗: Flash 信号若 45s 未到 (Flash 渲染 hang / 旧 SWF 没加 sendRevealReady), 强行 reveal 防卡死.
        // 45s 是生产默认值；测试可通过 internal 构造重载注入更短 deadline，但 watchdog
        // 仍只是降级 reveal，永远不能充当 bootstrap_reveal_ready 的成功回执.
        private bool _revealWaitingJs;
        private bool _revealWaitingFlash;
        private bool _revealPerformed;
        // Reveal crosses one UI message-pump turn before retiring Bootstrap's
        // WebView2.  The reservation is attempt + generation bound so Reset or a
        // replacement attempt can invalidate an already queued callback without
        // letting it expose the wrong Flash process.
        private bool _revealScheduled;
        private int _revealScheduleGeneration;
        private string _revealScheduledAttemptId;
        internal Func<Action, bool> RevealNextTickDispatcherForTests;
        private System.Threading.Timer _flashRevealWatchdog;
        internal const int FLASH_REVEAL_WATCHDOG_DEFAULT_MS = 45000;
        private readonly int _flashRevealWatchdogMs;
        private BootstrapRevealCurtain _revealCurtain;

        // Startup frontdoor: title readiness is only the second reveal gate.
        // The final gate is an exact-attempt UiData scene receipt (s:1 + ga).
        private string _frontdoorMode;
        private bool _revealWaitingScene;
        private string _frontdoorTitleCallId;
        private bool _frontdoorEntryDispatched;
        private int _frontdoorTitleConnection;
        private int _frontdoorReadyConnection;
        private System.Threading.Timer _frontdoorSceneWatchdog;
        private bool _lastPlayedPersistedForAttempt;

        private sealed class CharacterCreateOpenContext
        {
            internal string Mode;
            internal string OpenRequestId;
            internal JObject RebuildSnapshot;
            internal string RebuildSource;
            internal string SubmittedCharacterName;
        }

        private CharacterCreateOpenContext _characterCreateContext;
        private bool _characterCreateSnapshotReceived;
        private bool _characterCreatePreparingSubmit;
        private bool _characterCreateDurable;
        private bool _characterCreateDisplayNameCustomized;
        private string _characterCreateDisplayName;
        private string _characterCreateCallId;
        private System.Threading.Timer _characterCreateSnapshotTimer;
        private bool _characterCreateSnapshotTimedOut;
        private System.Threading.Timer _characterCreateDefinitiveTimer;
        private bool _characterCreateDefinitiveTimedOut;
        internal const int CHARACTER_CREATE_SNAPSHOT_TIMEOUT_MS = 15000;
        internal const int CHARACTER_CREATE_DEFINITIVE_TIMEOUT_MS = 15000;

        // Focused test seams. Production uses BootstrapPanel/XmlSocketServer.
        internal Action<JObject> CharacterCreateWebPostForTests;
        internal Action<JObject> CharacterCreateAs2PushForTests;

        // ==================== 公共 API ====================

        /// <summary>
        /// 状态变更事件。参数：(state, message, silentAtEmit)。
        /// Phase D Step D11: silentAtEmit 在 SetState 锁内快照, 避免 subscriber 延迟执行时
        /// re-read live 状态导致旧事件被错误判定 non-silent (silent teardown 窗口内).
        /// 订阅方 (Program.cs UI 广播) 按 silentAtEmit=true 过滤不 post 给 BootstrapUI.
        /// </summary>
        public event Action<string, string, bool> OnStateChanged;

        public string CurrentState
        {
            get { lock (_stateLock) { return _state.ToString(); } }
        }

        public bool RevealPerformed
        {
            get { lock (_stateLock) { return _revealPerformed; } }
        }

        internal bool CharacterCreateEntryPending
        {
            get
            {
                lock (_stateLock)
                    return _state == State.Ready && _frontdoorMode == "create"
                        && _characterCreateDurable && !_revealPerformed;
            }
        }

        internal StartupBootstrapClose? CommittedStartupClose
        {
            get { lock (_stateLock) { return _committedStartupClose; } }
        }

        internal bool ClosingStartupBootstrap => CommittedStartupClose.HasValue;

        internal StartupBootstrapClose? CaptureReadyFrontdoorClose()
        {
            lock (_stateLock) return CaptureReadyFrontdoorCloseLocked();
        }

        private StartupBootstrapClose? CaptureReadyFrontdoorCloseLocked()
        {
            if (_state != State.Ready || _frontdoorMode != "load" || !_revealWaitingScene
                || _frontdoorEntryDispatched || _revealPerformed || _revealScheduled
                || _form?.FlashHostPanel.Visible != false || string.IsNullOrEmpty(_pendingSlot)
                || TrustedRegressionSlots.RequiresRuntimeEntry(_pendingSlot)
                || _frontdoorPublication is not StartupBootstrapClose publication
                || publication.AttemptId != _currentAttemptId || !ReferenceEquals(publication.Flash, _currentFlashProcess)
                || publication.Connection != _frontdoorReadyConnection || !IsFrontdoorLoadConnectionCurrent(publication.Connection)
                || !_windowManager.TryGetPublishedBootstrapCloseTarget(publication.EmbedTicket, publication.FlashPid, out var target)
                || target != publication.Target) return null;
            return publication;
        }

        internal bool TryResetForReadyFrontdoorClose(StartupBootstrapClose close)
        {
            lock (_stateLock)
            {
                if (_form?.IsShutdownAdmissionClosed != true || CaptureReadyFrontdoorCloseLocked() != close) return false;
                Reset(null, "user_close", close);
                return true;
            }
        }

        internal AgentRuntimeLaunchSnapshot
            CaptureAgentRuntimeLaunchSnapshot()
        {
            lock (_stateLock)
            {
                return new AgentRuntimeLaunchSnapshot(
                    _state,
                    _currentAttemptId,
                    _pendingSlot,
                    _currentFlashProcess,
                    _agentRuntimeSaveSignature);
            }
        }

        internal bool HasAcceptedTitleReceipt(string attemptId)
        {
            if (string.IsNullOrEmpty(attemptId))
                return false;
            lock (_stateLock)
            {
                return string.Equals(_currentAttemptId, attemptId, StringComparison.Ordinal)
                    && string.Equals(
                    _acceptedTitleAttemptId,
                    attemptId,
                    StringComparison.Ordinal);
            }
        }

        internal bool TrySendTrustedResolvedSaveEntry(
            string expectedSlot,
            string expectedAttemptId,
            Func<bool> isShutdownAdmissionClosed = null)
        {
            const string fixedPayload =
                "{\"task\":\"console\",\"command\":"
                + "\"#func:_root.agentEnterResolvedSave()\"}\0";

            // Match every other lifecycle-sensitive socket transition in
            // this class: connection-transition -> launch-state -> client.
            // This prevents a reconnect from slipping between the title/
            // attempt proof and the exact-generation write.
            if (_socketServer == null)
                return false;
            return _socketServer.RunWithConnectionTransitionFence(
                delegate
            {
                lock (_stateLock)
                {
                    if (!TrustedRegressionSlots.RequiresRuntimeEntry(expectedSlot)
                        || !string.Equals(
                            _pendingSlot,
                            expectedSlot,
                            StringComparison.Ordinal)
                        || !string.Equals(
                            _currentAttemptId,
                            expectedAttemptId,
                            StringComparison.Ordinal)
                        || !string.Equals(
                            _acceptedTitleAttemptId,
                            expectedAttemptId,
                            StringComparison.Ordinal)
                        || _state != State.Ready
                        || (isShutdownAdmissionClosed != null
                            && isShutdownAdmissionClosed())
                        || !_socketServer.TryGetReadyGeneration(
                            out int generation))
                    {
                        return false;
                    }
                    return _socketServer.TrySendIfGen(
                        fixedPayload,
                        generation);
                }
            });
        }

        internal static string ComputeAgentRuntimeSaveSignature(
            string slot,
            CF7Launcher.Save.SolResolveResult resolvedSave)
        {
            if (string.IsNullOrEmpty(slot)
                || resolvedSave == null)
            {
                return null;
            }

            var payload = new JObject
            {
                ["slot"] = slot,
                ["decision"] =
                    resolvedSave.WireDecision != null
                        ? (JToken)resolvedSave.WireDecision
                        : JValue.CreateNull(),
                ["source"] =
                    resolvedSave.Source != null
                        ? (JToken)resolvedSave.Source
                        : JValue.CreateNull(),
                ["snapshot"] =
                    resolvedSave.Snapshot != null
                        ? resolvedSave.Snapshot.DeepClone()
                        : JValue.CreateNull()
            };
            JToken canonical =
                CanonicalizeSaveSignatureToken(payload);
            byte[] utf8 = Encoding.UTF8.GetBytes(
                canonical.ToString(Formatting.None));
            return Convert.ToHexString(
                SHA256.HashData(utf8));
        }

        private static JToken CanonicalizeSaveSignatureToken(
            JToken token)
        {
            if (token == null)
                return JValue.CreateNull();
            if (token.Type == JTokenType.Object)
            {
                var canonicalObject = new JObject();
                foreach (JProperty property
                    in ((JObject)token).Properties()
                        .OrderBy(
                            value => value.Name,
                            StringComparer.Ordinal))
                {
                    canonicalObject.Add(
                        property.Name,
                        CanonicalizeSaveSignatureToken(
                            property.Value));
                }
                return canonicalObject;
            }
            if (token.Type == JTokenType.Array)
            {
                var canonicalArray = new JArray();
                foreach (JToken item in (JArray)token)
                {
                    canonicalArray.Add(
                        CanonicalizeSaveSignatureToken(
                            item));
                }
                return canonicalArray;
            }
            return token.DeepClone();
        }

        public JObject BuildAgentSaveStatus()
        {
            lock (_stateLock)
            {
                JObject status = new JObject();
                status["attemptId"] = _currentAttemptId != null ? (JToken)_currentAttemptId : JValue.CreateNull();
                status["slot"] = _pendingSlot != null ? (JToken)_pendingSlot : JValue.CreateNull();

                if (_resolvedSave != null)
                {
                    status["decision"] = _resolvedSave.WireDecision != null ? (JToken)_resolvedSave.WireDecision : JValue.CreateNull();
                    status["kind"] = _resolvedSave.Kind.ToString();
                    status["source"] = _resolvedSave.Source != null ? (JToken)_resolvedSave.Source : JValue.CreateNull();
                    status["corruptDetail"] = _resolvedSave.CorruptDetail != null ? (JToken)_resolvedSave.CorruptDetail : JValue.CreateNull();
                }
                else
                {
                    status["decision"] = JValue.CreateNull();
                    status["kind"] = JValue.CreateNull();
                    status["source"] = JValue.CreateNull();
                    status["corruptDetail"] = JValue.CreateNull();
                }

                return status;
            }
        }

        /// <summary>
        /// Phase D Step D11: silent prewarm 谓词. 用于 BMH.RequireIdleOrTearDown 判断
        /// 是否可 "同步 tear down prewarm 再继续 cmd" (而不是 reject 为 not_idle).
        /// 包含 _prewarmAborting=true 的 teardown 窗口, 避免 Resetting 态错误命中 reject.
        /// </summary>
        public bool IsInSilentPrewarm
        {
            get
            {
                lock (_stateLock)
                {
                    if (_pendingSlot != null || _launchChoice != null) return false;
                    return _prewarmAborting
                        || _state == State.Spawning
                        || _state == State.WaitingConnect
                        || _state == State.WaitingHandshake
                        || _state == State.PrewarmHandshakeHeld;
                }
            }
        }

        public GameLaunchFlow(
            XmlSocketServer socketServer,
            MessageRouter router,
            ProcessManager processManager,
            WindowManager windowManager,
            GuardianForm form,
            BootstrapPanel bootstrapPanel,
            Action readyWiring,
            Action hotkeyGuardSpawn,
            CF7Launcher.Save.SaveResolutionContext saveCtx,
            Action<string> persistLastPlayedSlot = null)
            : this(
                socketServer,
                router,
                processManager,
                windowManager,
                form,
                bootstrapPanel,
                readyWiring,
                hotkeyGuardSpawn,
                saveCtx,
                FLASH_REVEAL_WATCHDOG_DEFAULT_MS,
                persistLastPlayedSlot)
        {
        }

        internal GameLaunchFlow(
            XmlSocketServer socketServer,
            MessageRouter router,
            ProcessManager processManager,
            WindowManager windowManager,
            GuardianForm form,
            BootstrapPanel bootstrapPanel,
            Action readyWiring,
            Action hotkeyGuardSpawn,
            CF7Launcher.Save.SaveResolutionContext saveCtx,
            int flashRevealWatchdogMs,
            Action<string> persistLastPlayedSlot = null)
            : this(
                socketServer,
                router,
                processManager,
                windowManager,
                form,
                bootstrapPanel,
                readyWiring,
                hotkeyGuardSpawn,
                saveCtx,
                flashRevealWatchdogMs,
                persistLastPlayedSlot,
                null)
        {
        }

        internal GameLaunchFlow(
            XmlSocketServer socketServer,
            MessageRouter router,
            ProcessManager processManager,
            WindowManager windowManager,
            GuardianForm form,
            BootstrapPanel bootstrapPanel,
            Action readyWiring,
            Action hotkeyGuardSpawn,
            CF7Launcher.Save.SaveResolutionContext saveCtx,
            int flashRevealWatchdogMs,
            Action<string> persistLastPlayedSlot,
            IFrontdoorBgmLease frontdoorBgmLease)
        {
            if (flashRevealWatchdogMs <= 0)
                throw new ArgumentOutOfRangeException(nameof(flashRevealWatchdogMs));

            _socketServer = socketServer;
            _router = router;
            _processManager = processManager;
            _windowManager = windowManager;
            _form = form;
            _bootstrapPanel = bootstrapPanel;
            _readyWiring = readyWiring;
            _hotkeyGuardSpawn = hotkeyGuardSpawn;
            _saveCtx = saveCtx;
            _persistLastPlayedSlot = persistLastPlayedSlot;
            _frontdoorBgmLease = frontdoorBgmLease;
            _flashRevealWatchdogMs = CF7Launcher.Config.DevSwfBackend.Enabled ? Math.Max(45000, flashRevealWatchdogMs) : flashRevealWatchdogMs;

            // Phase D Step D4: bootstrap_handshake 改 RegisterAsync 以支持 prewarm 模式的 held callback.
            // Async handler: 锁内判 prewarm/legacy 分支 → 锁外 respond() 同步写 socket (respond 本身 gen-bound).
            _router.RegisterAsync("bootstrap_handshake", HandleBootstrapHandshakeAsync);
            _router.RegisterSyncForGeneration("bootstrap_ready", HandleBootstrapReady);
            // Phase 2b-ext: Flash 帧 81 "封面" 发来的 reveal 信号, 清 _revealWaitingFlash
            _router.RegisterSyncForGeneration("bootstrap_reveal_ready", HandleBootstrapRevealReady);
            _router.RegisterSync("character_create_response", HandleCharacterCreateResponse);
            _router.RegisterSync("scene_initialization_failed", HandleSceneInitializationFailed);
            LogManager.Log("[LaunchFlow] bootstrap_handshake registered (async)");
            LogManager.Log("[LaunchFlow] bootstrap_ready registered");
            LogManager.Log("[LaunchFlow] bootstrap_reveal_ready registered");
            LogManager.Log("[LaunchFlow] character_create_response registered");

            _processManager.OnFlashExited += OnFlashExitedExternal;
            _socketServer.OnClientReadyForGeneration += OnSocketClientReady;
            _socketServer.OnClientDisconnectedForGeneration += OnSocketClientDisconnected;
        }

        /// <summary>玩家选择 slot 后启动游戏。锁内快照 slot，后续使用局部变量。
        /// Phase D Step D5: 扩展接 prewarm 三种情形:
        ///   - Idle → legacy path (TransitionToSpawning)
        ///   - WaitingConnect / WaitingHandshake (prewarm 中 handshake 未到) → 存 slot, 握手到达后走快路径
        ///   - PrewarmHandshakeHeld → flush held callback + TransitionToEmbedding
        ///   - 其他 state → reject (already launching)
        /// 超时回收窗口保留一次选档请求。重复、手动取消与退出请求不得触发存档写入。
        /// </summary>
        public void StartGame(string slot) { StartGame(slot, false, false); }

        /// <summary>
        /// Explicit fresh path retained for AgentControl callers. It supplies an
        /// empty resolution override only; it never deletes SOL, shadow JSON, or
        /// tombstones. Bootstrap character creation uses OpenCharacterCreate.
        /// </summary>
        public void StartFreshGame(string slot, bool deferJsReveal, bool requireFlashReveal)
        {
            StartGameInternal(
                slot,
                deferJsReveal,
                requireFlashReveal,
                SolResolveResult.NewEmpty(),
                true,
                null,
                null);
        }

        public void StartGameFromBootstrap(
            string slot,
            bool deferJsReveal,
            bool requireFlashReveal)
        {
            StartGameInternal(
                slot,
                deferJsReveal,
                requireFlashReveal,
                null,
                false,
                "load",
                null);
        }

        /// <summary>
        /// Phase 2b-ext: 扩展签名支持 defer reveal.
        /// deferJsReveal: 前端要求等 reveal_ok 才真正 panel swap (典型: 片头视频播放中).
        /// requireFlashReveal: 等 Flash 帧 81 发 bootstrap_reveal_ready 才 panel swap (用于遮掩 Flash 内部 asset 加载时间).
        /// 两者独立, 可分别/同时 opt-in; 都 false 时保持原即时 reveal 语义.
        /// </summary>
        public void StartGame(string slot, bool deferJsReveal, bool requireFlashReveal)
        {
            StartGameInternal(
                slot,
                deferJsReveal,
                requireFlashReveal,
                null,
                false,
                null,
                null);
        }

        private void StartGameInternal(
            string slot,
            bool deferJsReveal,
            bool requireFlashReveal,
            SolResolveResult resolvedOverride,
            bool useResolvedOverride,
            string frontdoorMode,
            CharacterCreateOpenContext characterCreateContext,
            bool settingsRecoveryChecked=false)
            => StartWithRecoveryCommand(slot, deferJsReveal, requireFlashReveal, resolvedOverride,
                useResolvedOverride, frontdoorMode, characterCreateContext, settingsRecoveryChecked, null);

        private void StartWithRecoveryCommand(string slot, bool deferJsReveal, bool requireFlashReveal,
            SolResolveResult resolvedOverride, bool useResolvedOverride, string frontdoorMode,
            CharacterCreateOpenContext characterCreateContext, bool settingsRecoveryChecked, RecoveryCommand recovery)
        {
            LaunchChoice choice;
            lock (_stateLock)
            {
                if (_launchChoice != null || _resolvingChoice != null || !ChoiceAvailableLocked())
                {
                    LogManager.Log("[LaunchFlow] StartGame ignored before save admission: state=" + _state);
                    return;
                }
                _launchChoice = choice = new LaunchChoice { Slot = slot, Recovery = recovery };
            }
            ContinueGameChoice(choice, slot, deferJsReveal, requireFlashReveal, resolvedOverride,
                useResolvedOverride, frontdoorMode, characterCreateContext, settingsRecoveryChecked);
        }

        private void ContinueGameChoice(LaunchChoice choice, string slot,
            bool deferJsReveal, bool requireFlashReveal, SolResolveResult resolvedOverride,
            bool useResolvedOverride, string frontdoorMode, CharacterCreateOpenContext characterCreateContext,
            bool settingsRecoveryChecked)
        {
            void Resume() => ContinueGameChoice(choice, slot, deferJsReveal, requireFlashReveal, resolvedOverride,
                useResolvedOverride, frontdoorMode, characterCreateContext, settingsRecoveryChecked);
            lock (_stateLock) if (!AdmitChoiceLocked(choice, Resume)) return;
            if (_saveCtx?.Archive?.Handoff?.Allowed(slot) == false)
            {
                FailChoice(choice, "runtime_handoff_conflict");
                return;
            }
            if(!settingsRecoveryChecked && _saveCtx?.SettingsRecovery!=null) {
                BeginSettingsRecovery(choice,slot,()=>ContinueGameChoice(choice,slot,deferJsReveal,requireFlashReveal,resolvedOverride,
                    useResolvedOverride,frontdoorMode,characterCreateContext,true),useResolvedOverride && resolvedOverride?.Kind==DecisionKind.Empty);
                return;
            }
            PerfTrace.Mark("launch.start_game",
                "slot=" + slot
                + " deferJsReveal=" + deferJsReveal
                + " requireFlashReveal=" + requireFlashReveal);
            // Phase C protocol v2: 锁外解析存档决议。避免在握手状态锁里做文件 I/O。
            // SolResolver 自身线程安全（使用 ArchiveTask 的 _lock）。
            CF7Launcher.Save.SolResolveResult resolved = useResolvedOverride
                ? resolvedOverride
                : null;
            string resolvedSaveSignature = null;
            bool configureAudioGate = false;
            bool armAudioGate = false;
            if (!useResolvedOverride && _saveCtx != null)
            {
                lock (_stateLock)
                {
                    if (!AdmitChoiceLocked(choice, Resume)) return;
                    _resolvingChoice = choice;
                }
                try
                {
                    if (!CanCommitLaunchChoice()) return;
                    resolved = ResolveWithRecovery(ref slot);
                    if (resolved == null)
                    {
                        ReturnToPicker(choice);
                        return;
                    }
                    LogManager.Log("[LaunchFlow] save resolved: wire=" + resolved.WireDecision
                        + " kind=" + resolved.Kind
                        + " source=" + (resolved.Source != null ? resolved.Source : "n/a"));
                }
                catch (Exception ex)
                {
                    if (ex is InvalidOperationException && _saveCtx.Archive?.Handoff != null)
                    {
                        LogManager.Log("[LaunchFlow] handoff rejected: " + ex);
                        FailChoice(choice, "runtime_handoff_conflict");
                        return;
                    }
                    LogManager.Log("[LaunchFlow] SolResolver EXCEPTION: " + ex);
                    resolved = CF7Launcher.Save.SolResolveResult.CorruptFromException(ex);
                }
                finally
                {
                    lock (_stateLock) if (ReferenceEquals(_resolvingChoice, choice)) _resolvingChoice = null;
                }
                if (!string.Equals(slot, choice.Slot, StringComparison.Ordinal))
                {
                    // The recovery chooser opened a distinct, already committed role.
                    // Inspect its settings context without replaying the recovery or Begin.
                    choice.Slot = slot;
                    ContinueGameChoice(choice, slot, deferJsReveal, requireFlashReveal, resolved, true,
                        frontdoorMode, characterCreateContext, false);
                    return;
                }
            }
            void ResumePrepared() => ContinueGameChoice(choice, slot, deferJsReveal, requireFlashReveal,
                resolved, true, frontdoorMode, characterCreateContext, true);
            try
            {
                resolvedSaveSignature =
                    ComputeAgentRuntimeSaveSignature(
                        slot,
                        resolved);
            }
            catch (Exception ex)
            {
                LogManager.Log(
                    "[LaunchFlow] Agent Runtime save signature failed: "
                    + ex.Message);
            }

            Action<string> heldCbToInvoke = null;
            string heldJsonToSend = null;
            CF7Launcher.Save.SolResolveResult resolvedToSeedOnHeld = null;
            string slotToSeedOnHeld = null;
            // C2-β: prewarm consume 路径下若 saveDecision="repairable", 锁外通知 JS 打开修复卡片.
            JObject repairNotifyForJs = null;
            string repairNotifySlotPrewarm = null;
            bool requireHeldTransitionFence = false;

            lock (_stateLock)
            {
                if (!AdmitChoiceLocked(choice, ResumePrepared)) return;

                if (_state == State.PrewarmHandshakeHeld)
                {
                    // Do not acquire the socket transition barrier while holding _stateLock.
                    // The fenced phase below rechecks every gate with transition -> state order.
                    requireHeldTransitionFence = true;
                }
                else
                {
                    _launchChoice = null;
                    // Phase 2b-ext: defer reveal flags 在 attempt 入口 set (三条成功分支共用).
                    InvalidateRevealScheduleLocked();
                    _revealWaitingJs = deferJsReveal && !choice.IntroComplete;
                    _revealWaitingFlash = requireFlashReveal || frontdoorMode != null;
                    _revealPerformed = false;
                    ConfigureFrontdoorAttemptLocked(
                        frontdoorMode,
                        characterCreateContext);

                    if (_state == State.Idle)
                    {
                        _pendingSlot = slot;
                        _currentAttemptId = Guid.NewGuid().ToString("N");
                        _acceptedTitleAttemptId = null;
                        _resolvedSave = resolved;
                        _agentRuntimeSaveSignature =
                            resolvedSaveSignature;
                        _cachedReady.Clear();
                        CancelWaitTimerLocked();
                        CancelZombieTimerLocked();
                        configureAudioGate = true;
                        armAudioGate = deferJsReveal;
                        TransitionToSpawning();
                    }
                    else if (_state == State.WaitingConnect || _state == State.WaitingHandshake)
                    {
                        // prewarm 进行中, 握手尚未到达: 只存 slot/resolved, 不改 state, 不 bump attemptId,
                        // 待 handshake 到达时 HandleBootstrapHandshakeAsync 走 _pendingSlot != null 快路径.
                        _pendingSlot = slot;
                        _resolvedSave = resolved;
                        _agentRuntimeSaveSignature =
                            resolvedSaveSignature;
                        CancelPrewarmDeadlineLocked();
                        configureAudioGate = true;
                        armAudioGate = deferJsReveal;
                        LogManager.Log("[LaunchFlow] StartGame consumed into prewarm (pre-handshake) state=" + _state);
                    }
                    else
                    {
                        LogManager.Log("[LaunchFlow] StartGame ignored: state=" + _state);
                        return;
                    }
                }
            }

            if (requireHeldTransitionFence)
            {
                Action beforeHeldFence = BeforeHeldTransitionFenceForTests;
                if (beforeHeldFence != null) beforeHeldFence();

                bool accepted = _socketServer != null
                    && _socketServer.RunWithConnectionTransitionFence(delegate
                    {
                        bool sendHeld = false;
                        lock (_stateLock)
                        {
                            // Recheck all admission gates after taking transition -> state.  A
                            // replacement disconnect may have changed Held to WaitingConnect while
                            // StartGame moved from its optimistic first phase into this fence.
                            if (!AdmitChoiceLocked(choice, ResumePrepared)) return false;
                            if (_state != State.PrewarmHandshakeHeld
                                && _state != State.WaitingConnect
                                && _state != State.WaitingHandshake) return false;

                            _launchChoice = null;
                            InvalidateRevealScheduleLocked();
                            _revealWaitingJs = deferJsReveal && !choice.IntroComplete;
                            _revealWaitingFlash = requireFlashReveal || frontdoorMode != null;
                            _revealPerformed = false;
                            ConfigureFrontdoorAttemptLocked(
                                frontdoorMode,
                                characterCreateContext);
                            _pendingSlot = slot;
                            _resolvedSave = resolved;
                            _agentRuntimeSaveSignature =
                                resolvedSaveSignature;
                            CancelPrewarmDeadlineLocked();
                            configureAudioGate = true;
                            armAudioGate = deferJsReveal;

                            if (_state == State.WaitingConnect
                                || _state == State.WaitingHandshake)
                            {
                                LogManager.Log("[Prewarm] StartGame retained for replacement handshake state="
                                    + _state);
                                return true;
                            }

                            if (!IsHeldHandshakeGenerationCurrentLocked())
                            {
                                int staleGeneration = _heldHandshakeGeneration;
                                _heldHandshakeCallback = null;
                                _heldHandshakeGeneration = 0;
                                _heldHandshakeReceivedMs = 0;
                                CancelWaitTimerLocked();
                                SetState(State.WaitingConnect, "");
                                ArmWaitTimeoutLocked(WAIT_CONNECT_MS,
                                    "socket_replacement_ready_timeout");
                                LogManager.Log("[Prewarm] StartGame deferred stale held handshake generation="
                                    + staleGeneration + " current=" + _socketServer.CurrentGeneration);
                                return true;
                            }

                            heldCbToInvoke = _heldHandshakeCallback;
                            _heldHandshakeCallback = null;
                            _heldHandshakeGeneration = 0;
                            heldJsonToSend = BuildHandshakeResponseJsonLocked();
                            if (_resolvedSave != null && _resolvedSave.DeferredShadowSeed)
                            {
                                resolvedToSeedOnHeld = _resolvedSave;
                                slotToSeedOnHeld = _pendingSlot;
                            }
                            if (_resolvedSave != null
                                && _resolvedSave.Kind == CF7Launcher.Save.DecisionKind.Repairable
                                && _resolvedSave.CorruptionReport != null)
                            {
                                repairNotifyForJs = (JObject)_resolvedSave.CorruptionReport.DeepClone();
                                repairNotifySlotPrewarm = _pendingSlot;
                            }
                            long heldMs = Environment.TickCount64 - _heldHandshakeReceivedMs;
                            _heldHandshakeReceivedMs = 0;
                            LogManager.Log("[Prewarm] normal_flush held_ms=" + heldMs);
                            TransitionToEmbedding();
                            sendHeld = true;
                        }

                        // Still inside _acceptTransitionLock, but outside _stateLock: the bound
                        // response either completes before replacement or replacement wins first
                        // and the state recheck above retains the slot for its new handshake.
                        if (sendHeld)
                        {
                            if (resolvedToSeedOnHeld != null && _saveCtx != null && _saveCtx.Resolver != null)
                                _saveCtx.Resolver.CommitDeferredShadowSeed(slotToSeedOnHeld, resolvedToSeedOnHeld);
                            Action beforeHeldSend = BeforeHeldCallbackSendForTests;
                            if (beforeHeldSend != null) beforeHeldSend();
                            SendHeldCallback(heldCbToInvoke, heldJsonToSend, "normal_flush");
                        }
                        return true;
                    });
                if (!accepted)
                {
                    LogManager.Log("[LaunchFlow] StartGame held flush rejected after transition recheck");
                    return;
                }
            }
            if (configureAudioGate)
            {
                if (armAudioGate) CF7Launcher.Tasks.AudioTask.ArmBootstrapBgmGate();
                else CF7Launcher.Tasks.AudioTask.CancelBootstrapBgmGate();

                // An OP starts immediately after admission, so it takes audio now.
                // Legacy non-Bootstrap callers keep their historical admission
                // handoff.  Bootstrap load/create keeps the frontdoor track across
                // Flash and paper-doll loading; the exact reveal performs the handoff.
                if (deferJsReveal || frontdoorMode == null)
                {
                    YieldFrontdoorBgm(
                        "launch_accepted:" +
                        (frontdoorMode ?? "legacy"));
                }
            }
            // C2-β: prewarm consume 路径下若 saveDecision="repairable", 通知 JS 打开修复卡片.
            if (repairNotifyForJs != null && _bootstrapPanel != null)
                NotifyRepairRequiredToJs(repairNotifySlotPrewarm, repairNotifyForJs);
        }

        private void ConfigureFrontdoorAttemptLocked(
            string frontdoorMode,
            CharacterCreateOpenContext characterCreateContext)
        {
            CancelCharacterCreateDefinitiveTimerLocked();
            CancelCharacterCreateSnapshotTimerLocked();
            CancelFrontdoorSceneWatchdogLocked();
            _frontdoorMode = frontdoorMode;
            _frontdoorPublication = null;
            _revealWaitingScene = frontdoorMode != null;
            _frontdoorTitleCallId = null;
            _frontdoorEntryDispatched = false;
            _frontdoorTitleConnection = 0;
            _frontdoorReadyConnection = 0;
            _lastPlayedPersistedForAttempt = false;
            _characterCreateContext = characterCreateContext;
            _characterCreateSnapshotReceived = false;
            _characterCreatePreparingSubmit = false;
            _characterCreateDurable = false;
            _characterCreateDisplayNameCustomized = false;
            _characterCreateDisplayName = null;
            _characterCreateCallId = null;
            _characterCreateSnapshotTimedOut = false;
            _characterCreateDefinitiveTimedOut = false;
        }

        private void ClearFrontdoorAttemptLocked()
        {
            CancelCharacterCreateDefinitiveTimerLocked();
            CancelCharacterCreateSnapshotTimerLocked();
            CancelFrontdoorSceneWatchdogLocked();
            _frontdoorMode = null;
            _frontdoorPublication = null;
            _revealWaitingScene = false;
            _frontdoorTitleCallId = null;
            _frontdoorEntryDispatched = false;
            _frontdoorTitleConnection = 0;
            _frontdoorReadyConnection = 0;
            _lastPlayedPersistedForAttempt = false;
            _characterCreateContext = null;
            _characterCreateSnapshotReceived = false;
            _characterCreatePreparingSubmit = false;
            _characterCreateDurable = false;
            _characterCreateDisplayNameCustomized = false;
            _characterCreateDisplayName = null;
            _characterCreateCallId = null;
            _characterCreateSnapshotTimedOut = false;
            _characterCreateDefinitiveTimedOut = false;
        }

        public bool OpenCharacterCreate(
            string mode,
            string requestedSlotKey,
            string openRequestId,
            out string attemptId,
            out string slotKey,
            out string error,
            bool settingsRecoveryChecked=false,
            string generatedSlot=null)
        {
            attemptId = null;
            slotKey = null;
            error = null;
            if(_saveCtx?.SettingsRecovery!=null && !settingsRecoveryChecked) { error="settings_recovery_required";return false; }
            string exactOpenRequestId;
            if (!TryValidateCharacterCreateOpenRequestId(
                    openRequestId,
                    out exactOpenRequestId))
            {
                error = "open_request_id_invalid";
                return false;
            }
            if (!string.Equals(mode, "new", StringComparison.Ordinal)
                && !string.Equals(mode, "rebuild", StringComparison.Ordinal))
            {
                error = "invalid_mode";
                return false;
            }

            lock (_stateLock)
            {
                bool admissible = _launchChoice == null && _resolvingChoice == null
                    && _form?.IsShutdownAdmissionClosed != true && !_prewarmAborting && !ExpirePrewarmLocked()
                    && _pendingSlot == null
                    && (_state == State.Idle
                        || _state == State.WaitingConnect
                        || _state == State.WaitingHandshake
                        || _state == State.PrewarmHandshakeHeld);
                if (!admissible)
                {
                    error = "not_idle";
                    return false;
                }
            }

            CharacterCreateOpenContext context = new CharacterCreateOpenContext();
            context.Mode = mode;
            context.OpenRequestId = exactOpenRequestId;
            if (mode == "new")
            {
                if (!string.IsNullOrEmpty(requestedSlotKey))
                {
                    error = "new_slot_key_must_be_host_generated";
                    return false;
                }
                if(generatedSlot!=null)slotKey=generatedSlot;
                else if (!TryCreateUnusedSlotKey(out slotKey, out error))
                    return false;
                if (_saveCtx?.Archive?.Handoff?.Allowed(slotKey) == false) { error = "trial_slot_only"; return false; }
                try { _saveCtx?.Archive?.Handoff?.Begin(slotKey, creating: true); }
                catch (InvalidOperationException) { error = "runtime_handoff_conflict"; return false; }
            }
            else
            {
                if (!SaveSlotKey.TryValidateExisting(requestedSlotKey, out slotKey))
                {
                    error = string.IsNullOrEmpty(requestedSlotKey)
                        ? "slot_missing"
                        : "invalid_slot_key";
                    return false;
                }
                if (_saveCtx == null || _saveCtx.Resolver == null)
                {
                    error = "save_resolver_unavailable";
                    return false;
                }

                if (_saveCtx.Archive?.Handoff?.Allowed(slotKey) == false || _saveCtx.Archive?.Handoff?.Protected(slotKey) == true)
                {
                    error = "runtime_handoff_protected";
                    return false;
                }
                bool archiveDiscovered = false;
                try
                {
                    archiveDiscovered = _saveCtx.Archive != null
                        && _saveCtx.Archive.SlotExistsSync(slotKey);
                }
                catch (Exception ex)
                {
                    LogManager.Log("[CharacterCreate] rebuild discovery failed: " + ex.Message);
                    error = "rebuild_snapshot_unavailable";
                    return false;
                }

                SolResolveResult rebuildResolved;
                if(!_saveCtx.CanMutate(slotKey)) { error="settings_recovery_required";return false; }
                try
                {
                    rebuildResolved = _saveCtx.Resolver.Resolve(
                        slotKey,
                        _saveCtx.SwfPath);
                }
                catch (Exception ex)
                {
                    LogManager.Log("[CharacterCreate] rebuild resolve failed: " + ex.Message);
                    error = "rebuild_snapshot_unavailable";
                    return false;
                }

                if (rebuildResolved != null
                    && (rebuildResolved.Kind == DecisionKind.Snapshot
                        || rebuildResolved.Kind == DecisionKind.Repairable)
                    && rebuildResolved.Snapshot != null)
                {
                    JObject snapshot = rebuildResolved.Snapshot.DeepClone() as JObject;
                    SaveMigrator.NormalizeResolvedSnapshot(snapshot);
                    if (!SaveMigrator.ValidateResolvedSnapshot(snapshot)
                        || string.IsNullOrEmpty(rebuildResolved.Source))
                    {
                        error = "rebuild_snapshot_unverifiable";
                        return false;
                    }
                    context.RebuildSnapshot = snapshot;
                    context.RebuildSource = rebuildResolved.Source;
                }
                else if (rebuildResolved != null
                    && rebuildResolved.Kind == DecisionKind.Deleted)
                {
                    // A tombstone is the logical authority: a tombstone-only
                    // slot can be rebuilt without resurrecting the old SOL.
                    // If an inconsistent shadow is also present, it must first
                    // become the verified rotating backup used by submit.
                    if (!archiveDiscovered)
                    {
                        error = "slot_not_found";
                        return false;
                    }
                    JObject priorShadow;
                    string priorShadowError;
                    bool priorLoaded = _saveCtx.Archive.TryLoadShadowSync(
                        slotKey,
                        out priorShadow,
                        out priorShadowError);
                    if (priorLoaded)
                    {
                        SaveMigrator.NormalizeResolvedSnapshot(priorShadow);
                        if (!SaveMigrator.ValidateResolvedSnapshot(priorShadow))
                        {
                            error = "rebuild_snapshot_unverifiable";
                            return false;
                        }
                        context.RebuildSnapshot = priorShadow.DeepClone() as JObject;
                        context.RebuildSource = "json_shadow_tombstoned";
                    }
                    else if (!string.Equals(
                            priorShadowError,
                            "not_found",
                            StringComparison.Ordinal))
                    {
                        error = "rebuild_snapshot_unverifiable";
                        return false;
                    }
                }
                else if (rebuildResolved != null
                    && rebuildResolved.Kind == DecisionKind.Empty)
                {
                    // Empty is admissible only when no unverified prior data
                    // would be destroyed. A malformed/invalid discovered shadow
                    // must not be relabelled as an empty slot by the resolver.
                    if (archiveDiscovered)
                    {
                        JObject priorShadow;
                        string priorShadowError;
                        bool priorLoaded = _saveCtx.Archive.TryLoadShadowSync(
                            slotKey,
                            out priorShadow,
                            out priorShadowError);
                        if (priorLoaded)
                        {
                            SaveMigrator.NormalizeResolvedSnapshot(priorShadow);
                            if (!SaveMigrator.ValidateResolvedSnapshot(priorShadow))
                            {
                                error = "rebuild_snapshot_unverifiable";
                                return false;
                            }
                            context.RebuildSnapshot = priorShadow.DeepClone() as JObject;
                            context.RebuildSource = "json_shadow";
                        }
                        else if (!string.Equals(
                                priorShadowError,
                                "not_found",
                                StringComparison.Ordinal))
                        {
                            error = "rebuild_snapshot_unverifiable";
                            return false;
                        }
                    }
                    else
                    {
                        // Rebuild never allocates caller-chosen identities.
                        // New slots must use the Host-generated new-mode key.
                        error = "slot_not_found";
                        return false;
                    }
                }
                else
                {
                    error = "rebuild_snapshot_unverifiable";
                    return false;
                }
            }

            StartGameInternal(
                slotKey,
                false,
                true,
                SolResolveResult.NewEmpty(),
                true,
                "create",
                context,
                settingsRecoveryChecked);

            lock (_stateLock)
            {
                if (!ReferenceEquals(_characterCreateContext, context)
                    || !string.Equals(_pendingSlot, slotKey, StringComparison.Ordinal)
                    || string.IsNullOrEmpty(_currentAttemptId))
                {
                    // A synchronous create cannot report failure and later open a hidden
                    // attempt. Its asynchronous owner may resubmit only if nothing was sent.
                    if (_launchChoice is { Deferred: true } delayed && delayed.Slot == slotKey)
                        _launchChoice = null;
                    error = "launch_not_started";
                    return false;
                }
                attemptId = _currentAttemptId;
            }

            PostCharacterCreateState(
                "starting",
                attemptId,
                slotKey,
                null,
                null,
                null);
            return true;
        }

        public bool SubmitCharacterCreate(
            string openRequestId,
            string attemptId,
            string slotKey,
            bool displayNameCustomized,
            string displayName,
            JObject draft,
            out string error)
        {
            error = null;
            string exactSlot;
            if (!SaveSlotKey.TryValidateExisting(slotKey, out exactSlot))
            {
                error = "invalid_slot_key";
                return false;
            }
            string exactOpenRequestId;
            if (!TryValidateCharacterCreateOpenRequestId(
                    openRequestId,
                    out exactOpenRequestId))
            {
                error = "open_request_id_invalid";
                return false;
            }
            string normalizedDisplayName = null;
            if (displayNameCustomized
                && !SaveSlotCatalog.TryNormalizeDisplayName(
                    displayName,
                    out normalizedDisplayName,
                    out error))
                return false;
            if (!TryValidateCharacterCreateDraft(draft, out error))
                return false;
            if (_saveCtx == null || _saveCtx.Archive == null)
            {
                error = "archive_unavailable";
                return false;
            }

            CharacterCreateOpenContext context;
            string createCallId = null;
            lock (_stateLock)
            {
                bool exactAttempt = _frontdoorMode == "create"
                    && _characterCreateContext != null
                    && string.Equals(
                        _characterCreateContext.OpenRequestId,
                        exactOpenRequestId,
                        StringComparison.Ordinal)
                    && string.Equals(_currentAttemptId, attemptId, StringComparison.Ordinal)
                    && string.Equals(_pendingSlot, exactSlot, StringComparison.Ordinal);
                if (!exactAttempt)
                {
                    error = "stale_attempt";
                    return false;
                }
                if (!_characterCreateSnapshotReceived)
                {
                    error = "snapshot_not_ready";
                    return false;
                }
                if (_characterCreatePreparingSubmit || _characterCreateCallId != null
                    || _characterCreateDurable)
                {
                    error = "submit_already_pending";
                    return false;
                }
                _characterCreatePreparingSubmit = true;
                context = _characterCreateContext;
            }

            if (string.Equals(context.Mode, "rebuild", StringComparison.Ordinal)
                && context.RebuildSnapshot != null)
            {
                string backupPath;
                string backupError;
                string backupDisplayName = ResolveRebuildBackupDisplayName(
                    exactSlot,
                    context.RebuildSnapshot,
                    normalizedDisplayName);
                if (!_saveCtx.Archive.RebuildBackups.TryWriteLatest(
                        exactSlot,
                        backupDisplayName,
                        context.RebuildSnapshot,
                        context.RebuildSource,
                        out backupPath,
                        out backupError))
                {
                    lock (_stateLock)
                    {
                        if (ReferenceEquals(_characterCreateContext, context)
                            && string.Equals(_currentAttemptId, attemptId, StringComparison.Ordinal))
                            _characterCreatePreparingSubmit = false;
                    }
                    error = "backup_failed:" + (backupError ?? "unknown");
                    return false;
                }
            }

            lock (_stateLock)
            {
                bool stillExact = ReferenceEquals(_characterCreateContext, context)
                    && _frontdoorMode == "create"
                    && string.Equals(_currentAttemptId, attemptId, StringComparison.Ordinal)
                    && string.Equals(_pendingSlot, exactSlot, StringComparison.Ordinal)
                    && _characterCreatePreparingSubmit
                    && _characterCreateCallId == null
                    && !_characterCreateDurable;
                if (!stillExact)
                {
                    error = "stale_attempt";
                    return false;
                }
                _characterCreatePreparingSubmit = false;
                _characterCreateDisplayNameCustomized = displayNameCustomized;
                _characterCreateDisplayName = normalizedDisplayName;
                context.SubmittedCharacterName = draft.Value<string>("characterName");
                createCallId = Guid.NewGuid().ToString("N");
                _characterCreateCallId = createCallId;
            }

            if (string.Equals(context.Mode, "rebuild", StringComparison.Ordinal))
            {
                try
                {
                    string priorHash = _saveCtx.Resolver.CurrentSolHash(exactSlot, _saveCtx.SwfPath);
                    _saveCtx.Archive.PrepareRebuildSync(exactSlot, createCallId, priorHash);
                }
                catch (Exception ex)
                {
                    lock (_stateLock)
                    {
                        if (ReferenceEquals(_characterCreateContext, context)
                            && string.Equals(_currentAttemptId, attemptId, StringComparison.Ordinal))
                        {
                            _characterCreateCallId = null;
                        }
                    }
                    error = "reset_failed:" + ex.GetType().Name;
                    return false;
                }
            }

            JObject command = new JObject
            {
                ["task"] = "cmd",
                ["action"] = "characterCreate",
                ["v"] = 1,
                ["callId"] = createCallId,
                ["attemptId"] = attemptId,
                ["slotKey"] = exactSlot,
                ["draft"] = draft.DeepClone()
            };
            lock (_stateLock)
            {
                if (string.Equals(_characterCreateCallId, createCallId, StringComparison.Ordinal)
                    && string.Equals(_currentAttemptId, attemptId, StringComparison.Ordinal))
                    ArmCharacterCreateDefinitiveTimerLocked(attemptId, exactSlot);
            }
            PostCharacterCreateState(
                "submitting", attemptId, exactSlot, null, null, null);
            PushFrontdoorCommand(command);
            return true;
        }

        internal static bool TryValidateCharacterCreateDraft(
            JObject draft,
            out string error)
        {
            error = null;
            if (draft == null)
            {
                error = "draft_missing";
                return false;
            }
            string[] keys = new string[]
            {
                "characterName",
                "gender",
                "height",
                "faceIdentifier",
                "hairIdentifier",
                "upperIdentifier",
                "lowerIdentifier",
                "footwearIdentifier",
                "difficulty"
            };
            if (draft.Properties().Count() != keys.Length)
            {
                error = "draft_shape_invalid";
                return false;
            }
            for (int i = 0; i < keys.Length; i++)
            {
                JToken value = draft[keys[i]];
                if (value == null || value.Type == JTokenType.Null
                    || value.Type == JTokenType.Undefined)
                {
                    error = "draft_shape_invalid";
                    return false;
                }
            }
            return true;
        }

        private bool TryCreateUnusedSlotKey(
            out string slotKey,
            out string error)
        {
            slotKey = null;
            error = null;
            for (int i = 0; i < 16; i++)
            {
                string candidate = SaveSlotKey.CreateNew();
                try
                {
                    bool archiveExists = _saveCtx != null
                        && _saveCtx.Archive != null
                        && _saveCtx.Archive.SlotExistsSync(candidate);
                    bool solExists = _saveCtx != null
                        && _saveCtx.Locator != null
                        && _saveCtx.Locator.FindSolFile(
                            candidate,
                            _saveCtx.SwfPath) != null;
                    if (!archiveExists && !solExists)
                    {
                        slotKey = candidate;
                        return true;
                    }
                }
                catch (Exception ex)
                {
                    LogManager.Log("[CharacterCreate] slot allocation probe failed: " + ex.Message);
                    error = "slot_allocation_failed";
                    return false;
                }
            }
            error = "slot_allocation_exhausted";
            return false;
        }

        private string ResolveRebuildBackupDisplayName(
            string slotKey,
            JObject snapshot,
            string fallbackDisplayName)
        {
            string characterName = null;
            JArray player = snapshot != null ? snapshot["0"] as JArray : null;
            if (player != null && player.Count > 0
                && player[0] != null
                && player[0].Type != JTokenType.Null)
                characterName = player[0].ToString();
            string resolved = _saveCtx.Archive.SlotCatalog.ResolveDisplayName(
                slotKey,
                characterName);
            string normalized;
            string ignored;
            return SaveSlotCatalog.TryNormalizeDisplayName(
                    resolved,
                    out normalized,
                    out ignored)
                ? normalized
                : fallbackDisplayName;
        }

        private static bool TryValidateCharacterCreateOpenRequestId(
            string value,
            out string exact)
        {
            exact = null;
            if (string.IsNullOrEmpty(value) || value.Length > 128)
                return false;
            for (int i = 0; i < value.Length; i++)
                if (char.IsControl(value[i])) return false;
            exact = value;
            return true;
        }

        private void PushFrontdoorCommand(JObject command)
        {
            try
            {
                Action<JObject> testPush = CharacterCreateAs2PushForTests;
                if (testPush != null)
                {
                    testPush(command.DeepClone() as JObject);
                    return;
                }
                if (_socketServer != null)
                    _socketServer.PushToClient(command.ToString(Formatting.None));
            }
            catch (Exception ex)
            {
                LogManager.Log("[CharacterCreate] AS2 push failed: " + ex.Message);
            }
        }

        private void PostCharacterCreateState(
            string phase,
            string attemptId,
            string slotKey,
            string error,
            bool? retryable,
            JObject extra)
        {
            JObject message = new JObject
            {
                ["type"] = "bootstrap",
                ["cmd"] = "character_create_state",
                ["phase"] = phase
            };
            if (attemptId != null) message["attemptId"] = attemptId;
            if (slotKey != null) message["slotKey"] = slotKey;
            string openRequestId = null;
            lock (_stateLock)
            {
                if (_characterCreateContext != null
                    && (attemptId == null || string.Equals(
                        _currentAttemptId,
                        attemptId,
                        StringComparison.Ordinal))
                    && (slotKey == null || string.Equals(
                        _pendingSlot,
                        slotKey,
                        StringComparison.Ordinal)))
                    openRequestId = _characterCreateContext.OpenRequestId;
            }
            if (openRequestId != null)
                message["openRequestId"] = openRequestId;
            if (error != null) message["error"] = error;
            if (retryable.HasValue) message["retryable"] = retryable.Value;
            if (extra != null)
            {
                foreach (JProperty property in extra.Properties())
                    message[property.Name] = property.Value.DeepClone();
            }
            PostFrontdoorWeb(message);
        }

        private void PostFrontdoorWeb(JObject message)
        {
            try
            {
                Action<JObject> testPost = CharacterCreateWebPostForTests;
                if (testPost != null)
                {
                    testPost(message.DeepClone() as JObject);
                    return;
                }
                if (_bootstrapPanel != null)
                    _bootstrapPanel.PostToWeb(message.ToString(Formatting.None));
            }
            catch (Exception ex)
            {
                LogManager.Log("[CharacterCreate] Web post failed: " + ex.Message);
            }
        }

        private void ArmCharacterCreateDefinitiveTimerLocked(
            string attemptId,
            string slotKey)
        {
            CancelCharacterCreateDefinitiveTimerLocked();
            _characterCreateDefinitiveTimedOut = false;
            _characterCreateDefinitiveTimer = new System.Threading.Timer(
                delegate(object _)
                {
                    OnCharacterCreateDefinitiveTimeout(attemptId, slotKey);
                },
                null,
                CHARACTER_CREATE_DEFINITIVE_TIMEOUT_MS,
                System.Threading.Timeout.Infinite);
        }

        private void CancelCharacterCreateDefinitiveTimerLocked()
        {
            if (_characterCreateDefinitiveTimer == null) return;
            try { _characterCreateDefinitiveTimer.Dispose(); }
            catch { }
            _characterCreateDefinitiveTimer = null;
        }

        private void ArmCharacterCreateSnapshotTimerLocked(
            string attemptId,
            string slotKey,
            string callId)
        {
            CancelCharacterCreateSnapshotTimerLocked();
            _characterCreateSnapshotTimedOut = false;
            _characterCreateSnapshotTimer = new System.Threading.Timer(
                delegate(object _)
                {
                    OnCharacterCreateSnapshotTimeout(attemptId, slotKey, callId);
                },
                null,
                CHARACTER_CREATE_SNAPSHOT_TIMEOUT_MS,
                System.Threading.Timeout.Infinite);
        }

        private void CancelCharacterCreateSnapshotTimerLocked()
        {
            if (_characterCreateSnapshotTimer == null) return;
            try { _characterCreateSnapshotTimer.Dispose(); }
            catch { }
            _characterCreateSnapshotTimer = null;
        }

        private void OnCharacterCreateSnapshotTimeout(
            string attemptId,
            string slotKey,
            string callId)
        {
            lock (_stateLock)
            {
                if (_characterCreateSnapshotTimedOut
                    || _characterCreateSnapshotReceived
                    || _state == State.Error
                    || _state == State.Resetting
                    || _frontdoorMode != "create"
                    || !string.Equals(
                        _frontdoorTitleCallId,
                        callId,
                        StringComparison.Ordinal)
                    || !string.Equals(
                        _currentAttemptId,
                        attemptId,
                        StringComparison.Ordinal)
                    || !string.Equals(
                        _pendingSlot,
                        slotKey,
                        StringComparison.Ordinal))
                    return;
                _characterCreateSnapshotTimedOut = true;
                CancelCharacterCreateSnapshotTimerLocked();
            }
            PostCharacterCreateState(
                "rejected",
                attemptId,
                slotKey,
                "snapshot_response_timeout",
                false,
                null);
        }

        private void OnCharacterCreateDefinitiveTimeout(
            string attemptId,
            string slotKey)
        {
            lock (_stateLock)
            {
                if (_characterCreateCallId == null || _characterCreateDurable
                    || _characterCreateDefinitiveTimedOut
                    || !string.Equals(_currentAttemptId, attemptId, StringComparison.Ordinal)
                    || !string.Equals(_pendingSlot, slotKey, StringComparison.Ordinal))
                    return;
                CancelCharacterCreateDefinitiveTimerLocked();
                _characterCreateDefinitiveTimedOut = true;
            }
            PostCharacterCreateState(
                "unknown",
                attemptId,
                slotKey,
                "definitive_response_timeout",
                false,
                null);
        }

        private string HandleCharacterCreateResponse(JObject message)
        {
            if (message == null || message.Value<int?>("v") != 1)
                return null;
            string operation = message.Value<string>("operation");
            string phase = message.Value<string>("phase");
            string callId = message.Value<string>("callId");
            string attemptId = message.Value<string>("attemptId");
            string slotKey;
            if (!SaveSlotKey.TryValidateExisting(
                    message.Value<string>("slotKey"),
                    out slotKey))
                return null;

            if (string.Equals(operation, "snapshot", StringComparison.Ordinal))
            {
                bool exactSnapshot;
                lock (_stateLock)
                {
                    exactSnapshot = _state != State.Error
                        && _state != State.Resetting
                        && _frontdoorMode == "create"
                        && !_characterCreateSnapshotTimedOut
                        && !string.IsNullOrEmpty(callId)
                        && string.Equals(_frontdoorTitleCallId, callId, StringComparison.Ordinal)
                        && string.Equals(_currentAttemptId, attemptId, StringComparison.Ordinal)
                        && string.Equals(_pendingSlot, slotKey, StringComparison.Ordinal);
                    if (exactSnapshot)
                        CancelCharacterCreateSnapshotTimerLocked();
                }
                if (!exactSnapshot)
                    return null;

                bool success = message.Value<bool?>("success") ?? false;
                if (string.Equals(phase, "snapshot", StringComparison.Ordinal)
                    && success)
                {
                    JObject projected;
                    if (!TryProjectCharacterCreateSnapshot(message, out projected))
                    {
                        lock (_stateLock)
                        {
                            if (_state == State.Error
                                || _state == State.Resetting
                                || !string.Equals(
                                    _frontdoorTitleCallId,
                                    callId,
                                    StringComparison.Ordinal)
                                || !string.Equals(
                                    _currentAttemptId,
                                    attemptId,
                                    StringComparison.Ordinal)
                                || !string.Equals(
                                    _pendingSlot,
                                    slotKey,
                                    StringComparison.Ordinal))
                                return null;
                        }
                        PostCharacterCreateState(
                            "rejected",
                            attemptId,
                            slotKey,
                            "snapshot_projection_invalid",
                            false,
                            null);
                        return null;
                    }
                    lock (_stateLock)
                    {
                        if (_state == State.Error
                            || _state == State.Resetting
                            || !string.Equals(_frontdoorTitleCallId, callId, StringComparison.Ordinal)
                            || !string.Equals(_currentAttemptId, attemptId, StringComparison.Ordinal)
                            || !string.Equals(_pendingSlot, slotKey, StringComparison.Ordinal))
                            return null;
                        _characterCreateSnapshotReceived = true;
                        projected["openRequestId"] =
                            _characterCreateContext.OpenRequestId;
                    }
                    PostFrontdoorWeb(projected);
                    return null;
                }

                if (string.Equals(phase, "rejected", StringComparison.Ordinal)
                    || (string.Equals(phase, "snapshot", StringComparison.Ordinal)
                        && !success))
                {
                    lock (_stateLock)
                    {
                        if (_state == State.Error
                            || _state == State.Resetting
                            || !string.Equals(
                                _frontdoorTitleCallId,
                                callId,
                                StringComparison.Ordinal)
                            || !string.Equals(
                                _currentAttemptId,
                                attemptId,
                                StringComparison.Ordinal)
                            || !string.Equals(
                                _pendingSlot,
                                slotKey,
                                StringComparison.Ordinal))
                            return null;
                    }
                    PostCharacterCreateState(
                        "rejected",
                        attemptId,
                        slotKey,
                        message.Value<string>("error") ?? "snapshot_rejected",
                        message.Value<bool?>("retryable") ?? true,
                        null);
                }
                return null;
            }

            if (!string.Equals(operation, "create", StringComparison.Ordinal))
                return null;
            if (string.Equals(phase, "durable", StringComparison.Ordinal))
            {
                bool accepted = message["success"]?.Type == JTokenType.Boolean && (bool)message["success"]
                    && message["localFlush"]?.Type == JTokenType.Boolean && (bool)message["localFlush"]
                    && (message["durable"] == null || message["durable"].Type == JTokenType.Boolean && (bool)message["durable"]);
                string displayName;
                bool displayNameCustomized;
                CharacterCreateOpenContext creation;
                lock (_stateLock)
                {
                    if (!accepted
                        || _state == State.Error
                        || _state == State.Resetting
                        || _frontdoorMode != "create"
                        || _characterCreateDurable
                        || string.IsNullOrEmpty(callId)
                        || !string.Equals(_characterCreateCallId, callId, StringComparison.Ordinal)
                        || !string.Equals(_currentAttemptId, attemptId, StringComparison.Ordinal)
                        || !string.Equals(_pendingSlot, slotKey, StringComparison.Ordinal))
                        return null;
                    _characterCreateDurable = true;
                    CancelCharacterCreateDefinitiveTimerLocked();
                    MaybeArmFrontdoorSceneWatchdogLocked();
                    displayName = _characterCreateDisplayName;
                    displayNameCustomized = _characterCreateDisplayNameCustomized;
                    creation = _characterCreateContext;
                }

                bool receiptRecorded = true, shadowReady = true;
                if (creation?.Mode == "rebuild")
                {
                    receiptRecorded = shadowReady = false;
                    try
                    {
                        _saveCtx.Archive.ConfirmRebuildSync(slotKey, callId, creation.SubmittedCharacterName);
                        receiptRecorded = true;
                        shadowReady = _saveCtx.Archive.PublishConfirmedRebuild(slotKey, _saveCtx.Resolver, _saveCtx.SwfPath);
                    }
                    catch (Exception ex) { LogManager.Log("[CharacterCreate] rebuild remains protected: " + ex.Message); }
                }
                string normalized;
                string metadataError = null;
                bool metadataSaved = receiptRecorded && _saveCtx != null
                    && _saveCtx.Archive != null
                    && (displayNameCustomized
                        ? _saveCtx.Archive.SlotCatalog.TrySetDisplayName(
                            slotKey,
                            displayName,
                            out normalized,
                            out metadataError)
                        : _saveCtx.Archive.SlotCatalog.TryRemoveDisplayName(
                            slotKey,
                            out metadataError));
                JObject extra = new JObject
                {
                    ["metadataSaved"] = metadataSaved,
                    ["displayNameCustomized"] = displayNameCustomized
                };
                if (!metadataSaved)
                    extra["warning"] = metadataError ?? "metadata_save_failed";
                if (!shadowReady)
                    extra["detail"] = receiptRecorded
                        ? "新角色已写入游戏存档。副本仍受保护，下次刷新目录时会重新核验。"
                        : "新角色已写入游戏存档，原槽的删除保护已变更或无法更新。请检查已删除列表。";
                PostCharacterCreateState(
                    "durable", attemptId, slotKey, null, null, extra);
                return null;
            }

            if (string.Equals(phase, "rejected", StringComparison.Ordinal))
            {
                lock (_stateLock)
                {
                    if (_state == State.Error
                        || _state == State.Resetting
                        || _frontdoorMode != "create"
                        || string.IsNullOrEmpty(callId)
                        || !string.Equals(_characterCreateCallId, callId, StringComparison.Ordinal)
                        || !string.Equals(_currentAttemptId, attemptId, StringComparison.Ordinal)
                        || !string.Equals(_pendingSlot, slotKey, StringComparison.Ordinal))
                        return null;
                    if (_characterCreateDurable)
                    {
                        bool durableSceneRejected = (message.Value<bool?>("durable") ?? false)
                            && _revealWaitingScene
                            && _state != State.Error;
                        if (!durableSceneRejected)
                            return null;
                        TransitionToError(
                            message.Value<string>("error")
                                ?? "character_create_stage_rejected");
                        return null;
                    }
                    else
                    {
                        CancelCharacterCreateDefinitiveTimerLocked();
                        _characterCreatePreparingSubmit = false;
                        _characterCreateCallId = null;
                    }
                }
                PostCharacterCreateState(
                    "rejected",
                    attemptId,
                    slotKey,
                    message.Value<string>("error") ?? "create_rejected",
                    message.Value<bool?>("retryable") ?? true,
                    null);
            }
            // A flat AS2 scene_ready envelope is diagnostic only. The reveal
            // authority is the exact UiData s:1 + ga packet observed below.
            return null;
        }

        private bool TryProjectCharacterCreateSnapshot(
            JObject response,
            out JObject projected)
        {
            projected = null;
            JObject constraints = response["constraints"] as JObject;
            JObject defaults = response["defaults"] as JObject;
            JObject appearance = response["appearanceCatalog"] as JObject;
            JObject faces = appearance != null
                ? appearance["faces"] as JObject
                : null;
            if (constraints == null || defaults == null || appearance == null
                || defaults["male"] as JObject == null
                || defaults["female"] as JObject == null
                || faces == null
                || faces["male"] as JObject == null
                || faces["female"] as JObject == null
                || !IsStrictCharacterCreateAppearanceCatalog(
                    appearance["upper"] as JObject)
                || !IsStrictCharacterCreateAppearanceCatalog(
                    appearance["lower"] as JObject)
                || !IsStrictCharacterCreateAppearanceCatalog(
                    appearance["footwear"] as JObject)
                || response["hairCatalog"] == null
                || response["difficulties"] == null)
                return false;

            projected = new JObject
            {
                ["type"] = "bootstrap",
                ["cmd"] = "character_create_snapshot",
                ["attemptId"] = response.Value<string>("attemptId"),
                ["slotKey"] = response.Value<string>("slotKey"),
                ["constraints"] = constraints.DeepClone(),
                ["defaults"] = defaults.DeepClone(),
                ["appearanceCatalog"] = appearance.DeepClone(),
                ["hairCatalog"] = response["hairCatalog"].DeepClone(),
                ["difficulties"] = response["difficulties"].DeepClone()
            };
            return true;
        }

        private static bool IsStrictCharacterCreateAppearanceCatalog(
            JObject catalog)
        {
            if (!HasExactCharacterCreateKeys(catalog, "male", "female"))
                return false;
            return IsStrictCharacterCreateAppearanceRows(catalog["male"] as JArray)
                && IsStrictCharacterCreateAppearanceRows(catalog["female"] as JArray);
        }

        private static bool IsStrictCharacterCreateAppearanceRows(JArray rows)
        {
            if (rows == null || rows.Count < 1 || rows.Count > 128)
                return false;
            foreach (JToken token in rows)
            {
                JObject row = token as JObject;
                if (!CF7Launcher.Tasks.TooltipDocumentSanitizer.HasExactKeysAllowingOptionalDocument(
                        row,
                        "identifier",
                        "name",
                        "iconName",
                        "itemType",
                        "introHTML",
                        "descHTML")
                    || !IsCharacterCreateShortText(row["identifier"])
                    || !IsCharacterCreateShortText(row["name"])
                    || !IsCharacterCreateShortText(row["iconName"])
                    || !IsCharacterCreateShortText(row["itemType"])
                    || !IsCharacterCreateRichText(row["introHTML"])
                    || !IsCharacterCreateRichText(row["descHTML"]))
                    return false;
                if (row["document"] != null)
                {
                    if (!CF7Launcher.Tasks.TooltipDocumentSanitizer.TrySanitize(row["document"], out var document))
                        return false;
                    row["document"] = document;
                }
            }
            return true;
        }

        private static bool HasExactCharacterCreateKeys(
            JObject value,
            params string[] expectedKeys)
        {
            if (value == null || value.Properties().Count() != expectedKeys.Length)
                return false;
            for (int i = 0; i < expectedKeys.Length; i++)
                if (value.Property(expectedKeys[i]) == null) return false;
            return true;
        }

        private static bool IsCharacterCreateShortText(JToken token)
        {
            if (token == null || token.Type != JTokenType.String)
                return false;
            string value = token.Value<string>();
            if (string.IsNullOrEmpty(value) || value.Length > 160)
                return false;
            foreach (char current in value)
                if (char.IsControl(current)) return false;
            return true;
        }

        private static bool IsCharacterCreateRichText(JToken token)
        {
            if (token == null || token.Type != JTokenType.String)
                return false;
            string value = token.Value<string>();
            if (string.IsNullOrEmpty(value) || value.Length > 131072)
                return false;
            foreach (char current in value)
            {
                if (char.IsControl(current)
                    && current != '\r'
                    && current != '\n'
                    && current != '\t')
                    return false;
            }
            return true;
        }

        private void PersistLastPlayedOnce(
            string attemptId,
            string slotKey)
        {
            Action<string> callback = null;
            lock (_stateLock)
            {
                if (_lastPlayedPersistedForAttempt
                    || !string.Equals(_currentAttemptId, attemptId, StringComparison.Ordinal)
                    || !string.Equals(_pendingSlot, slotKey, StringComparison.Ordinal))
                    return;
                _lastPlayedPersistedForAttempt = true;
                callback = _persistLastPlayedSlot;
            }
            try { if (callback != null) callback(slotKey); }
            catch (Exception ex)
            {
                LogManager.Log("[LaunchFlow] LastPlayedSlot callback failed: " + ex.Message);
            }
        }

        /// <summary>
        /// Phase D Step D3: 冷启动 prewarm 入口.
        /// Session-level latch (_prewarmTriggered) 保证一次 launcher 生命周期最多 prewarm 一次 —
        /// 即便 WebView2 engine reload / 强刷 bootstrap.html 导致 `ready` 消息重发, 此处 no-op 挡住.
        /// Separate cold-start and held-handshake deadlines. A click during retirement resumes once.
        /// Phase D Step D9 (Half-2) 才把 bootstrap.html `ready` 消息接到 Prewarm(); Half-1 只提供方法本体.
        /// </summary>
        public void Prewarm()
        {
            lock (_stateLock)
            {
                if (_state != State.Idle || _launchChoice != null)
                {
                    LogManager.Log("[Prewarm] ignored: state=" + _state);
                    return;
                }
                if (_prewarmTriggered)
                {
                    LogManager.Log("[Prewarm] ignored: session latch already triggered");
                    return;
                }
                _prewarmTriggered = true;
                _prewarmAborting = false;
                _currentAttemptId = Guid.NewGuid().ToString("N");
                _acceptedTitleAttemptId = null;
                _pendingSlot = null;       // 明确标记 prewarm 模式
                _resolvedSave = null;
                _agentRuntimeSaveSignature = null;
                _cachedReady.Clear();
                CancelWaitTimerLocked();
                CancelZombieTimerLocked();
                LogManager.Log("[Prewarm] triggered attemptId=" + _currentAttemptId);
                PerfTrace.Mark("launch.prewarm_triggered", "attemptId=" + _currentAttemptId);
                TransitionToSpawning();
                ArmPrewarmDeadlineLocked(_currentAttemptId);
            }
        }

        /// <summary>
        /// 锁内调用. attemptIdSnap 作为 timer callback 的 guard token —
        /// 不用 _timerGen 是因为 SetState 每次 bump 它, 健康 prewarm 流程多次 SetState 会误伤 token 匹配.
        /// </summary>
        private void ArmPrewarmDeadlineLocked(string attemptIdSnap)
        {
            CancelPrewarmDeadlineLocked();
            _prewarmStartedMs = Environment.TickCount64;
            _prewarmDeadlineTimer = new System.Threading.Timer(
                OnPrewarmDeadlineFired, attemptIdSnap, PREWARM_DEADLINE_MS, System.Threading.Timeout.Infinite);
        }

        private void CancelPrewarmDeadlineLocked()
        {
            CancelHeldDeadlineLocked();
            if (_prewarmDeadlineTimer != null)
            {
                try { _prewarmDeadlineTimer.Dispose(); } catch { }
                _prewarmDeadlineTimer = null;
            }
        }

        /// <summary>
        /// 冷启动总预算耗尽。委托给 DegradePrewarmFailureLocked 做统一的
        /// 拆 held callback + 拉 abort 门闩 + ThreadPool 派发 Reset 流程.
        /// 竞态保护:
        ///   - attemptId 快照错位 → drop (旧 attempt 的 stale timer)
        ///   - _pendingSlot != null → drop (用户已点 play, StartGame 接管)
        ///   - state == Idle → drop (Reset 已完成)
        /// </summary>
        private void OnPrewarmDeadlineFired(object stateObj)
        {
            string attemptIdSnap = stateObj as string;
            lock (_stateLock)
            {
                if (_currentAttemptId != attemptIdSnap)
                {
                    LogManager.Log("[Prewarm] deadline stale attempt, drop (snap=" + attemptIdSnap
                        + " current=" + _currentAttemptId + ")");
                    return;
                }
                if (_pendingSlot != null)
                {
                    LogManager.Log("[Prewarm] deadline ignored: user already picked slot");
                    return;
                }
                if (_state is not (State.Spawning or State.WaitingConnect or State.WaitingHandshake or State.PrewarmHandshakeHeld))
                {
                    LogManager.Log("[Prewarm] deadline ignored: state=" + _state);
                    return;
                }
                DegradePrewarmFailureLocked("deadline", true);
            }
        }

        /// <summary>
        /// Phase D Step D7: prewarm 失败统一降级通道 (5-path 收敛: deadline / transition_to_error /
        /// flash_crash / socket_disconnected / reset_dismantle).
        /// 必须在 _stateLock 内调用. 幂等 (_prewarmAborting=true 时 no-op).
        /// 锁内拉 abort 门闩 + 取走 held callback + 取消 deadline; ThreadPool 派发 invoke + Reset.
        /// invokeCallback 参数:
        ///   - true: deadline / TransitionToError / flash_crash — 发 error 响应给 AS2 (原 socket 若已断, gen-bound respond 自动 drop)
        ///   - false: socket_disconnected — socket 已明确断, 显式跳过 invoke 更干净
        /// </summary>
        /// <param name="reason">路径标签, 拼进 error 字符串 "prewarm_" + reason</param>
        /// <param name="invokeCallback">是否 invoke held callback (false 仅用于 socket_disconnected 路径)</param>
        private void DegradePrewarmFailureLocked(string reason, bool invokeCallback)
        {
            if (_prewarmAborting) return;  // 幂等
            _prewarmAborting = true;
            _recyclingPrewarm = true;
            string retiringAttempt = _currentAttemptId;
            Action<string> cb = _heldHandshakeCallback;
            _heldHandshakeCallback = null;
            _heldHandshakeGeneration = 0;
            _heldHandshakeReceivedMs = 0;
            CancelWaitTimerLocked();
            CancelZombieTimerLocked();
            CancelPrewarmDeadlineLocked();

            string rsn = "prewarm_" + reason;
            LogManager.Log("[Prewarm] degrade reason=" + rsn + " hadHeldCb=" + (cb != null));
            ThreadPool.QueueUserWorkItem(delegate
            {
                try
                {
                    if (invokeCallback && cb != null)
                        SendHeldCallback(cb, "{\"task\":\"bootstrap_handshake\",\"success\":false,\"error\":\"" + rsn + "\"}", reason);
                    Reset(null, rsn, null, retiringAttempt);
                }
                catch (Exception ex) { LogManager.Log("[Prewarm] degrade worker error: " + ex.Message); }
            });
        }

        /// <summary>
        /// Phase D Step D10: 统一 send wrapper 打遥测 + invoke held callback.
        /// path tag: normal_flush / deadline / transition_to_error / flash_crash / reset_dismantle / socket_disconnected.
        /// 单一 owner 验证: grep "[Prewarm] handshake_send path=" 每条 prewarm 流最多一次.
        /// </summary>
        private void SendHeldCallback(Action<string> cb, string json, string path)
        {
            if (cb == null) return;
            LogManager.Log("[Prewarm] handshake_send path=" + path);
            try { cb(json); }
            catch (Exception ex) { LogManager.Log("[Prewarm] held cb invoke error path=" + path + ": " + ex.Message); }
        }

        /// <summary>
        /// Must be called with _stateLock held and, for a flush decision, with XmlSocket's
        /// connection-transition fence held outside it. TryGetReadyGeneration atomically proves
        /// both current connection identity and first-business-message readiness.
        /// </summary>
        private bool IsHeldHandshakeGenerationCurrentLocked()
        {
            if (_heldHandshakeCallback == null || _heldHandshakeGeneration <= 0
                || _socketServer == null) return false;
            int readyGeneration;
            try
            {
                return _socketServer.TryGetReadyGeneration(out readyGeneration)
                    && readyGeneration == _heldHandshakeGeneration;
            }
            catch { return false; }
        }

        /// <summary>
        /// 错误后重试：公共 API，收边界（不向外暴露 _pendingSlot / continuation 时序）。
        /// 内部 = 锁内快照 slot → 锁外 Reset(onIdle, reason) 驱动。
        /// Finding A fix: _pendingSlot == null 时 (例如 user_edit_* teardown 失败进 Error,
        /// 或 prewarm 路径残留的 Error) 不能走 Retry→StartGame(null)→握手回退 "default" —
        /// 会把用户误带到错误的默认槽启动。改为 Reset(null, "retry_no_slot") 清 Error 回 Idle,
        /// 让用户回到 slot picker 重新选择.
        /// </summary>
        public void Retry()
        {
            string slot;
            string frontdoorMode;
            bool characterCreateDurable;
            lock (_stateLock)
            {
                if (_state != State.Error)
                {
                    LogManager.Log("[LaunchFlow] Retry ignored: state=" + _state);
                    return;
                }
                slot = _pendingSlot;
                frontdoorMode = _frontdoorMode;
                characterCreateDurable = _characterCreateDurable;
            }
            if (slot == null)
            {
                LogManager.Log("[LaunchFlow] Retry with no pending slot → Reset to Idle, user must re-pick slot");
                Reset(null, "retry_no_slot");
                return;
            }
            if (string.Equals(frontdoorMode, "create", StringComparison.Ordinal)
                && !characterCreateDurable)
            {
                LogManager.Log("[LaunchFlow] Retry before durable create -> reset to slot picker");
                Reset(null, "retry_create_not_durable");
                return;
            }

            // A durable create is now an ordinary existing save. Retry must
            // enter through the load frontdoor and must never replay submit.
            if (frontdoorMode != null)
            {
                Reset(
                    delegate { StartGameFromBootstrap(slot, false, true); },
                    "retry_frontdoor");
                return;
            }

            // Legacy callers keep their historical retry route.
            Reset(delegate { StartGame(slot, false, true); }, "retry");
        }

        private void YieldFrontdoorBgm(string reason)
        {
            IFrontdoorBgmLease lease = _frontdoorBgmLease;
            if (lease == null) return;
            try { lease.YieldToGameplay(reason); }
            catch (Exception ex)
            {
                LogManager.Log(
                    "[LaunchFlow] frontdoor BGM yield failed: " +
                    ex.GetType().Name);
            }
        }

        private void EnterFrontdoorBgm(string reason)
        {
            IFrontdoorBgmLease lease = _frontdoorBgmLease;
            if (lease == null) return;
            try { lease.EnterFrontdoor(reason); }
            catch (Exception ex)
            {
                LogManager.Log(
                    "[LaunchFlow] frontdoor BGM enter failed: " +
                    ex.GetType().Name);
            }
        }

        private bool ShouldRestoreFrontdoorBgmLocked()
        {
            return !_revealPerformed;
        }

        private void RestoreFrontdoorBgmAfterResetIfEligible(
            bool restoreRequested,
            string reason)
        {
            if (!restoreRequested) return;
            lock (_stateLock)
            {
                // A reset continuation may immediately start a new attempt.  Only
                // an actual return to the still-visible Bootstrap frontdoor may
                // reacquire; only the actual reveal is a permanent handoff for
                // the old attempt. SceneReady alone may still leave Bootstrap visible.
                if (_state != State.Idle ||
                    !ShouldRestoreFrontdoorBgmLocked())
                {
                    return;
                }
            }
            EnterFrontdoorBgm(
                "reset_to_frontdoor:" + (reason ?? "unspecified"));
        }

        /// <summary>
        /// 重置到 Idle。Error/Ready/任意态都可调（幂等）。
        /// onIdle 在 Idle 到达后、锁外触发（continuation 契约，用于 Retry）。
        /// reason 写入日志，便于事后追踪（user_cancel / user_close / retry / prewarm_deadline / ...）。
        ///
        /// Phase D Step D11-R (Finding 2 fix): in-flight guard + pending queue.
        /// 并发入口 (OnFormClosing user_close / cancel_launch / prewarm_deadline /
        /// DegradePrewarmFailureLocked / Retry / user_edit_* ...) 走同一协议:
        ///   1. 第一个入场者拿 ownership: _resetInFlight=true, SetState(Resetting), 起 worker
        ///   2. 后续入场者只追加 onIdle 到 _pendingIdleCallbacks 并返回, 不重启 worker, 不重复 SetState
        ///   3. Worker 最终到 Idle 时锁内 snapshot+clear 队列, 锁外 flush 全部 callback
        ///   4. Idle 态直接入场 → 快路径 flush 立即返回
        /// 避免 "多路径同时 kill Flash / 关 socket / 走完整 teardown" 的重入灾难.
        /// </summary>
        public void Reset(Action onIdle, string reason) => Reset(onIdle, reason, null);

        private void Reset(Action onIdle, string reason, StartupBootstrapClose? startupClose,
            string retiringAttempt = null)
        {
            if (retiringAttempt == null)
            {
                NewSettingsRecoveryRequest();
                CF7Launcher.Tasks.AudioTask.CancelBootstrapBgmGate();
                DismissRevealCurtain();
            }
            LogManager.Log("[LaunchFlow] Reset requested reason=" + (reason ?? "(none)"));
            List<Action> idleFlushIfAlready = null;
            Process oldProcess = null;
            Action<string> heldCbForReset = null;   // prewarm 拆除时取走的 held callback
            bool enterWorker = false;
            bool restoreFrontdoorBgmWhenIdle = false;

            lock (_stateLock)
            {
                if (retiringAttempt != null)
                {
                    // A manual close/cancel may have won before the timer's worker ran.
                    if (!_recyclingPrewarm || !string.Equals(_currentAttemptId, retiringAttempt, StringComparison.Ordinal))
                        return;
                }
                else
                {
                    _launchChoice = null;
                    _recoveryTicket = null;
                    _recyclingPrewarm = false;
                }
                if (onIdle != null) _pendingIdleCallbacks.Add(onIdle);
                restoreFrontdoorBgmWhenIdle =
                    ShouldRestoreFrontdoorBgmLocked();
                // Close Agent Runtime title admission synchronously with the
                // reset request; an in-flight credential refresh must not
                // reuse a receipt from the attempt being torn down.
                _acceptedTitleAttemptId = null;
                ClearFrontdoorAttemptLocked();
                InvalidateRevealScheduleLocked();

                if (_state == State.Idle && !_resetInFlight)
                {
                    // 快路径: 已是 Idle 且无 worker, snapshot+clear 队列 flush outside lock
                    _currentAttemptId = null;
                    _acceptedTitleAttemptId = null;
                    _pendingSlot = null;
                    _currentFlashProcess = null;
                    _resolvedSave = null;
                    _agentRuntimeSaveSignature = null;
                    idleFlushIfAlready = new List<Action>(_pendingIdleCallbacks);
                    _pendingIdleCallbacks.Clear();
                }
                else if (_resetInFlight || _state == State.Resetting)
                {
                    // 已有 worker 在跑 teardown, 我们的 callback 刚追加进队列等它 flush.
                    LogManager.Log("[LaunchFlow] Reset coalesced (in-flight), reason=" + (reason ?? "(none)")
                        + " queueDepth=" + _pendingIdleCallbacks.Count);
                }
                else
                {
                    // Phase D Step D8: 判 "是否正在拆 prewarm"
                    // (_pendingSlot == null) && state ∈ 活跃 prewarm 集合.
                    // 无条件拉 _prewarmAborting 门闩防止 Reset 自关 socket 触发 OnSocketClientDisconnected
                    // 被识别为 "prewarm 失败" 再走 DegradePrewarmFailureLocked (互踩).
                    bool dismantlingPrewarm = (_pendingSlot == null)
                        && (_state == State.Spawning
                            || _state == State.WaitingConnect
                            || _state == State.WaitingHandshake
                            || _state == State.PrewarmHandshakeHeld);
                    if (dismantlingPrewarm && !_prewarmAborting)
                    {
                        _prewarmAborting = true;
                        heldCbForReset = _heldHandshakeCallback;
                        _heldHandshakeCallback = null;
                        _heldHandshakeGeneration = 0;
                        _heldHandshakeReceivedMs = 0;
                    }

                    // 第一个入场者: 拿 ownership
                    _resetInFlight = true;
                    oldProcess = _currentFlashProcess;
                    // Capture the attached source before Resetting retires its embed ticket.
                    // The separately attested Ready case has already passed the same persistence fence.
                    if (startupClose == null && reason == "user_close" && _form?.IsShutdownAdmissionClosed == true
                        && _state == State.Embedding && !_revealPerformed && !string.IsNullOrEmpty(_currentAttemptId)
                        && oldProcess != null && _passiveLaunchConnection > 0 && _passiveEmbeddingCancellation != null
                        && _windowManager.TryGetUnpublishedBootstrapCloseTarget(_passiveEmbeddingCancellation.Token,
                            (uint)oldProcess.Id, out var target))
                    {
                        startupClose = new(_currentAttemptId, oldProcess, (uint)oldProcess.Id, _passiveLaunchConnection,
                            _passiveEmbeddingCancellation.Token, target, Published: false);
                    }
                    if (startupClose.HasValue) _committedStartupClose = startupClose;
                    SetState(State.Resetting, "");
                    CancelWaitTimerLocked();
                    CancelZombieTimerLocked();
                    CancelPrewarmDeadlineLocked();
                    // Reset invalidates the reveal gate synchronously. Timer.Dispose alone cannot
                    // retract an already queued callback, so clear the wait flag before disposal;
                    // the callback's existing guard then drops without a fallback reveal/log.
                    _revealWaitingFlash = false;
                    CancelFlashRevealWatchdogLocked();
                    enterWorker = true;
                }
            }

            if (idleFlushIfAlready != null)
            {
                foreach (Action cb in idleFlushIfAlready)
                {
                    try { cb(); }
                    catch (Exception ex) { LogManager.Log("[LaunchFlow] Reset flush cb error: " + ex.Message); }
                }
                RestoreFrontdoorBgmAfterResetIfEligible(
                    restoreFrontdoorBgmWhenIdle,
                    reason);
                return;
            }
            if (!enterWorker) return;

            // === Teardown worker (仅 ownership 持有者执行) ===
            ManualResetEventSlim dcGate = new ManualResetEventSlim(false);
            Action dcHandler = delegate { dcGate.Set(); };
            bool needWaitDc = _socketServer.TrySubscribeOnClientDisconnected(dcHandler);

            Process oldProc = oldProcess;  // closure clarity
            Action<string> heldCbSnap = heldCbForReset;  // closure
            ThreadPool.QueueUserWorkItem(delegate
            {
                // Phase D Step D8: 如果这次 Reset 在拆 prewarm 且有 held callback, 先 invoke error 给 AS2.
                // 用 ThreadPool 之内的线程 fire 保证 "worker 内部一次性" 次序,
                // send 完了才开始 kill Flash / close socket (held cb 应该先到达 AS2).
                if (heldCbSnap != null)
                {
                    SendHeldCallback(heldCbSnap,
                        "{\"task\":\"bootstrap_handshake\",\"success\":false,\"error\":\"prewarm_reset_dismantle\"}",
                        "reset_dismantle");
                }

                bool resetSucceeded = true;
                bool devStopPending = CF7Launcher.Config.DevSwfBackend.Enabled && oldProc != null;
                bool fpStopPending = false;
                try
                {
                    bool closedStartup = false;
                    if (devStopPending)
                    {
                        // Never fall back to an FP20 close or queue a new launch on an
                        // unconfirmed exit. Keep the exact old instance across retries.
                        devStopPending = !_processManager.TryStopDevelopmentProjector(oldProc);
                        resetSucceeded = !devStopPending;
                        if (resetSucceeded && startupClose is { } devClosing)
                        {
                            _socketServer.ForceCloseCurrentClientIfGen(devClosing.Connection);
                            closedStartup = true;
                        }
                    }
                    else if (startupClose is { } closing)
                    {
                        string phase = closing.Published ? "unentered" : "unpublished";
                        LogManager.Log($"[LaunchFlow] closing {phase} bootstrap attempt={closing.AttemptId} generation={closing.Connection}");
                        closedStartup = _processManager.TryCloseStartupFlash(oldProc, closing.Target, phase);
                        if (closedStartup)
                            _socketServer.ForceCloseCurrentClientIfGen(closing.Connection);
                    }
                    if (!CF7Launcher.Config.DevSwfBackend.Enabled && !closedStartup && oldProc != null)
                    {
                        fpStopPending = true;
                        try
                        {
                            if (!oldProc.HasExited)
                            {
                                _processManager.RequestCloseBeforeDetach(_windowManager, oldProc);
                                _processManager.KillFlash(oldProc);
                            }
                            fpStopPending = !oldProc.HasExited && !oldProc.WaitForExit(3000);
                        }
                        catch { }
                        if (fpStopPending) resetSucceeded = false;
                    }
                    if (needWaitDc && !closedStartup)
                    {
                        if (!dcGate.Wait(5000))
                        {
                            if (startupClose is { } closingSocket) _socketServer.ForceCloseCurrentClientIfGen(closingSocket.Connection);
                            else _socketServer.ForceCloseCurrentClient();
                            if (!dcGate.Wait(1000)) resetSucceeded = false;
                        }
                    }
                }
                catch { resetSucceeded = false; }
                finally
                {
                    try { if (needWaitDc) _socketServer.OnClientDisconnected -= dcHandler; } catch { }
                    try { dcGate.Dispose(); } catch { }
                }
                bool finalOk = resetSucceeded;

                RunOnUi(delegate
                {
                    List<Action> toFlush = null;
                    bool errorBranch = false;
                    LaunchChoice failedChoice = null;

                    lock (_stateLock)
                    {
                        if (!devStopPending && !fpStopPending && _currentFlashProcess == oldProc) _currentFlashProcess = null;
                        // Phase D Step D8: Reset 完成即清 abort latch (若因 prewarm 进来的)
                        _prewarmAborting = false;
                        // Phase D Step D11-R: 清 _pendingSlot / _resolvedSave, 让 onIdle 里的 StartGame
                        // 能通过 D5 的 "_pendingSlot != null 防重复点击" 门闩进入 legacy 路径.
                        // (Retry → Reset(StartGame, "retry") → Idle → flush StartGame(slot) 必须能跑)
                        _pendingSlot = null;
                        _resolvedSave = null;
                        _agentRuntimeSaveSignature = null;
                        // Phase 2b-ext: 清 defer reveal flags, 下一 attempt 全新开始
                        _revealWaitingJs = false;
                        _revealWaitingFlash = false;
                        _revealPerformed = false;
                        CancelFlashRevealWatchdogLocked();

                        if (finalOk)
                        {
                            _currentAttemptId = null;
                            SetState(State.Idle, "");
                            _recyclingPrewarm = false;
                            _resetInFlight = false;
                            // 原子 snapshot+clear 队列, 锁外 flush
                            toFlush = new List<Action>(_pendingIdleCallbacks);
                            _pendingIdleCallbacks.Clear();
                            if (_launchChoice is { Deferred: true } choice)
                            {
                                choice.Deferred = false;
                                choice.FirstFailure = null;
                                toFlush.Add(choice.Resume);
                                choice.Resume = null;
                            }
                        }
                        else
                        {
                            // Error 分支: 清 _resetInFlight 让后续 Reset 可以重新进入 worker.
                            // Finding B fix: 同时丢弃 _pendingIdleCallbacks — 队列里的 callback
                            // 代表 "Reset 成功后要执行的请求" (user_edit_save onReady /
                            // Retry 的 StartGame / ...); Reset 既然失败, 这些请求已无上下文,
                            // 若保留到下一次 unrelated Reset 成功时 flush, 会串味跨请求 (例如
                            // 几分钟前的导入对话框/保存动作被今天的 retry 顺带重放). 调用方应
                            // 重新发起请求.
                            int dropped = _pendingIdleCallbacks.Count;
                            _pendingIdleCallbacks.Clear();
                            failedChoice = _launchChoice;
                            _launchChoice = null;
                            _recyclingPrewarm = false;
                            if (dropped > 0)
                                LogManager.Log("[LaunchFlow] Reset error branch dropped " + dropped + " pending callback(s)");
                            _resetInFlight = false;
                            errorBranch = true;
                        }
                    }

                    // Phase C: 清 WindowManager EmbedPhase (防下一 attempt 吃脏句柄)
                    if (_windowManager != null) _windowManager.ResetEmbedState();

                    if (errorBranch)
                    {
                        failedChoice?.Cancel?.Invoke();
                        string cleanup = devStopPending ? "dev_projector_exit_unconfirmed"
                            : fpStopPending ? "flash_exit_unconfirmed" : "reset_socket_force_close_failed";
                        TransitionToErrorCore(failedChoice?.FirstFailure ?? cleanup, false, failedChoice?.Slot,
                            failedChoice?.FirstFailure != null ? cleanup : null);
                        return;
                    }

                    // flush 锁外执行: callback 内部可能回调 StartGame / save / 其他 launchFlow API,
                    // 需 re-acquire _stateLock; 锁外 invoke 避免 reentry deadlock.
                    if (toFlush != null)
                    {
                        foreach (Action cb in toFlush)
                        {
                            try { cb(); }
                            catch (Exception ex) { LogManager.Log("[LaunchFlow] Reset onIdle cb error: " + ex.Message); }
                        }
                    }
                    RestoreFrontdoorBgmAfterResetIfEligible(
                        restoreFrontdoorBgmWhenIdle,
                        reason);
                });
            });
        }

        // ==================== 状态迁移（骨架，具体调用在 11b-α 落地）====================

        private void TransitionToSpawning()
        {
            // 锁内调用（StartGame 已持锁）
            // Phase C: 进入新 attempt 前先清 WindowManager 的 EmbedPhase 字段（防脏句柄被下一轮吃）
            if (_windowManager != null) _windowManager.ResetEmbedState();

            SetState(State.Spawning, "");
            // 仅为本次 spawn 留住原本正在操作的启动器。用户切走时不申请前台。
            Action<IntPtr> returnBootstrapInput = _form?.CaptureBootstrapFocusReturn(_windowManager);
            bool ok;
            try { ok = _processManager.Start(showWithoutActivating: _windowManager?.PassiveInput != null); }
            catch (Exception ex)
            {
                LogManager.Log("[LaunchFlow] processManager.Start threw: " + ex.Message);
                ok = false;
            }
            if (!ok)
            {
                if (CF7Launcher.Config.DevSwfBackend.Enabled)
                    _currentFlashProcess = _processManager.FlashProcess;
                TransitionToError("flash_start_failed");
                return;
            }
            _currentFlashProcess = _processManager.FlashProcess;
            if (_windowManager != null)
            {
                _windowManager.TrackProcess(_currentFlashProcess);
                // Phase C Step C1d: early reparent — Flash spawn 后立即后台 poll + SW_HIDE + SetParent 到 hidden FlashHostPanel
                // 压缩 top-level 可见窗口时间到 100-200ms；不触发 FireEmbedResult（reveal 由 EmbedFlashWindow 终点负责）
                if (_form != null && _form.FlashHostPanel != null)
                    _windowManager.ArmEarlyReparent(_currentFlashProcess, _form.FlashHostPanel, returnBootstrapInput);
            }
            if (_form != null)
                _form.TrackFlashProcess(_currentFlashProcess);
            SetState(State.WaitingConnect, "");
            ArmWaitTimeoutLocked(WAIT_CONNECT_MS, "socket_connect_timeout");
        }

        /// <summary>
        /// socket OnClientReady:
        ///   WaitingConnect → WaitingHandshake (首次连上);
        ///   Ready 态重连 (socket 短暂抖动后恢复) → 清 zombie timer 防延迟自杀.
        /// </summary>
        private void OnSocketClientReady(int readyGeneration)
        {
            // XmlSocket publishes this under its connection-transition barrier.  The guard is
            // still explicit so a future queued/forwarded callback cannot revive a superseded gen.
            if (readyGeneration <= 0 || _socketServer.CurrentGeneration != readyGeneration) return;
            lock (_stateLock)
            {
                if (_state == State.WaitingConnect)
                {
                    SetState(State.WaitingHandshake, "");
                    ArmWaitTimeoutLocked(WAIT_HANDSHAKE_MS, "handshake_timeout");
                }
                else if (_state == State.Ready)
                {
                    // 正常重连: 取消先前 OnSocketClientDisconnected armed 的 zombie timer,
                    // 否则 10s 后仍会按旧 attempt 触发, 错误地 ForceExit 健康会话.
                    CancelZombieTimerLocked();
                }
            }
        }

        /// <summary>HandleBootstrapHandshake 响应后调用（锁内）：触发异步 Embed。</summary>
        private void TransitionToEmbedding()
        {
            // Window discovery is bounded inside WindowManager. A live, disabled
            // source can then wait for safe focus publication without a deadline.
            CancelWaitTimerLocked();
            SetState(State.Embedding, "");
            Process flash = _currentFlashProcess;
            GuardianForm form = _form;
            WindowManager wm = _windowManager;
            if (flash == null || form == null || wm == null)
            {
                // spike / 测试路径：跳过 embed 直接 WaitingGameReady
                SetState(State.WaitingGameReady, "");
                return;
            }
            string attempt = _currentAttemptId;
            int connection = _socketServer.CurrentGeneration;
            CancellationToken cancellation = default;
            if (wm.PassiveInput != null)
            {
                if (!_socketServer.TryGetReadyGeneration(out connection))
                {
                    TransitionToError("embed_socket_disconnected");
                    return;
                }
                _passiveLaunchConnection = connection;
                _passiveEmbeddingCancellation = new CancellationTokenSource();
                cancellation = _passiveEmbeddingCancellation.Token;
            }
            Action<WindowManager.EmbedResult> embedded = result =>
            {
                if (cancellation.CanBeCanceled) OnPassiveEmbedResult(flash, attempt, connection, cancellation, result);
                else OnEmbedResult(flash, attempt, connection, result == WindowManager.EmbedResult.Prepared);
            };
            ThreadPool.QueueUserWorkItem(delegate
            {
                try { wm.EmbedFlashWindow(flash, form.FlashHostPanel, embedded, cancellation); }
                catch (Exception ex)
                {
                    LogManager.Log("[LaunchFlow] EmbedFlashWindow threw: " + ex.Message);
                    wm.NotifyEmbedFailure(embedded);
                }
            });
        }

        /// <summary>HandleBootstrapReady 命中 WaitingGameReady 时调用（锁内）。
        /// Phase 2b-ext: 不再直接 panel swap. 改为 state=Ready 广播 + 触发 TryPerformRevealLocked;
        /// panel swap requires JS, title, and exact-scene gates to be clear.
        /// 标题 watchdog 与入场 watchdog 分离：草稿编辑期没有场景 deadline；
        /// 只有普通读档命令已派发或建角 durable 后，才开始等待 exact scene。</summary>
        private void TransitionToReady(int generation)
        {
            CancelWaitTimerLocked();  // 清 game_ready 超时
            if (_frontdoorMode == "load")
            {
                _frontdoorReadyConnection = generation;
                if (_acceptedTitleAttemptId == _currentAttemptId && _frontdoorTitleConnection != generation)
                {
                    _acceptedTitleAttemptId = null;
                    _frontdoorTitleConnection = 0;
                    _revealWaitingFlash = true;
                }
            }
            SetState(State.Ready, "");
            if (_revealWaitingFlash)
            {
                ArmFlashRevealWatchdogLocked(_currentAttemptId);
            }
            TryDispatchFrontdoorLoadLocked();
            MaybeArmFrontdoorSceneWatchdogLocked();
            TryPerformRevealLocked();
        }

        /// <summary>全部 reveal gate 都清且未执行时，在锁内保留一次 exact-attempt UI 投递。</summary>
        private void TryPerformRevealLocked()
        {
            if (_revealPerformed) return;
            if (_revealScheduled) return;
            if (_state != State.Ready) return;   // 只在 Ready 态有意义; 未 Ready 时被外部 clear 也只是占位
            if (_revealWaitingJs) return;
            if (_revealWaitingFlash) return;
            if (_revealWaitingScene) return;
            string attemptId = _currentAttemptId;
            int scheduleGeneration = NextRevealScheduleGenerationLocked();
            _revealScheduled = true;
            _revealScheduledAttemptId = attemptId;
            // BeginInvoke 只证明消息已排队，不证明回调最终执行。复用现有有界
            // watchdog 覆盖 handle-destroy/drop；真正 commit 后才取消它。
            ArmFlashRevealWatchdogLocked(attemptId);
            // reveal_ok can arrive on BootstrapPanel.WebMessageReceived's UI callback.
            // Always cross one message-pump boundary before retiring that WebView2;
            // disposing the event source re-entrantly from its own callback is a
            // WebView2/COM lifecycle hazard.  The actual handoff remains ordered:
            // Bootstrap retirement still completes before FlashHostPanel is shown.
            bool queued = RunOnUiNextTick(delegate
            {
                CommitRevealOnUi(attemptId, scheduleGeneration);
            });
            if (!queued
                && _revealScheduled
                && _revealScheduleGeneration == scheduleGeneration
                && string.Equals(
                    _revealScheduledAttemptId,
                    attemptId,
                    StringComparison.Ordinal))
            {
                // Keep the watchdog armed. It will retry the next-pump reservation
                // for this exact attempt; a Reset/new attempt invalidates it first.
                _revealScheduled = false;
                _revealScheduledAttemptId = null;
                LogManager.Log(
                    "[LaunchFlow] reveal next-tick dispatch not queued; watchdog retained attemptId="
                    + (attemptId ?? "<null>"));
            }
        }

        private int NextRevealScheduleGenerationLocked()
        {
            _revealScheduleGeneration =
                _revealScheduleGeneration == int.MaxValue
                    ? 1
                    : _revealScheduleGeneration + 1;
            return _revealScheduleGeneration;
        }

        private void InvalidateRevealScheduleLocked()
        {
            _revealScheduled = false;
            _revealScheduledAttemptId = null;
            NextRevealScheduleGenerationLocked();
        }

        private void CommitRevealOnUi(
            string attemptId,
            int scheduleGeneration)
        {
            lock (_stateLock)
            {
                if (!_revealScheduled
                    || _revealScheduleGeneration != scheduleGeneration
                    || !string.Equals(
                        _revealScheduledAttemptId,
                        attemptId,
                        StringComparison.Ordinal)
                    || !string.Equals(
                        _currentAttemptId,
                        attemptId,
                        StringComparison.Ordinal)
                    || _state != State.Ready
                    || _revealWaitingJs
                    || _revealWaitingFlash
                    || _revealWaitingScene
                    || _revealPerformed)
                {
                    LogManager.Log(
                        "[LaunchFlow] stale reveal next-tick callback ignored attemptId="
                        + (attemptId ?? "<null>"));
                    return;
                }

                _revealScheduled = false;
                _revealScheduledAttemptId = null;
                _revealPerformed = true;
                CancelFlashRevealWatchdogLocked();
                CancelFrontdoorSceneWatchdogLocked();
                PerfTrace.Mark(
                    "launch.reveal_start",
                    "attemptId=" + attemptId);
                LogManager.Log("[LaunchFlow] performing reveal (panel swap)");
            }

            try { DoPerformReveal(attemptId, scheduleGeneration); }
            catch (Exception ex)
            {
                // Preserve RunOnUi's historical exception boundary: a reveal-side
                // presentation failure must be diagnosed without escaping through
                // the WinForms message pump after the ownership latch has committed.
                LogManager.Log(
                    "[LaunchFlow] reveal UI commit error: "
                    + ex.Message);
            }
        }

        /// <summary>真正的 reveal 副作用: readyWiring + BootstrapPanel 隐藏 + FlashHostPanel 显示 + hotkey guard 启动.
        /// A.1 (2026-05-24): 每段 PerfTrace.Scope 包裹 + duration 日志, 用于定位 boot 期 UI 冻 7s 的最贵段. 只观测不改行为.</summary>
        private void DoPerformReveal(string curtainAttempt, int curtainGeneration)
        {
            long revealStart = System.Diagnostics.Stopwatch.GetTimestamp();
            using (PerfTrace.Scope("reveal.ready_wiring"))
            {
                long t = System.Diagnostics.Stopwatch.GetTimestamp();
                try { if (_readyWiring != null) _readyWiring(); }
                catch (Exception ex) { LogManager.Log("[LaunchFlow] readyWiring error: " + ex.Message); }
                LogManager.Log("[RevealProbe] ready_wiring " + ElapsedMs(t).ToString("0.0") + "ms");
            }
            // Phase A Step A4: panel swap 替代原 Show/Hide 双 Form 切换
            using (PerfTrace.Scope("reveal.panel_swap"))
            {
                long t = System.Diagnostics.Stopwatch.GetTimestamp();
                BootstrapRevealCurtain curtain = null;
                try
                {
                    if (_form != null)
                    {
                        if (!_form.ArenaWorkerMode && _form.FlashHostPanel != null)
                        {
                            DismissRevealCurtain();
                            IntPtr curtainRoot = _form.IsHandleCreated ? _form.Handle : IntPtr.Zero;
                            BootstrapRevealCurtain created = null;
                            created = BootstrapRevealCurtain.TryCover(
                                _form,
                                _form.FlashHostPanel,
                                () => CanPresentRevealCurtain(curtainAttempt, curtainGeneration, curtainRoot),
                                delegate { System.Threading.Interlocked.CompareExchange(ref _revealCurtain, null, created); });
                            curtain = created;
                            if (curtain != null) _revealCurtain = curtain;
                            if (FocusTrace.Enabled) FocusTrace.Record("reveal.curtain_attempt", new {
                                attemptId = curtainAttempt, generation = curtainGeneration,
                                root = curtainRoot.ToInt64(), created = curtain != null });
                        }

                        long tBoot = System.Diagnostics.Stopwatch.GetTimestamp();
                        if (_form.BootstrapPanel != null) _form.BootstrapPanel.SetPanelVisible(false);
                        LogManager.Log("[RevealProbe] panel_swap.bootstrap_hide " + ElapsedMs(tBoot).ToString("0.0") + "ms");

                        long tFlash = System.Diagnostics.Stopwatch.GetTimestamp();
                        if (_form.FlashHostPanel != null) _form.FlashHostPanel.Visible = true;
                        LogManager.Log("[RevealProbe] panel_swap.flash_show " + ElapsedMs(tFlash).ToString("0.0") + "ms");

                        long tAct = System.Diagnostics.Stopwatch.GetTimestamp();
                        if (!_form.ArenaWorkerMode && (_windowManager?.PassiveInput == null || _windowManager.PassiveSessionForeground()))
                            _form.Activate();
                        LogManager.Log("[RevealProbe] panel_swap.activate " + ElapsedMs(tAct).ToString("0.0") + "ms");

                        if (curtain != null)
                        {
                            curtain.SyncBoundsAndOrder();
                            curtain.BeginFadeOut();
                        }
                    }
                }
                catch (Exception ex)
                {
                    DismissRevealCurtain();
                    LogManager.Log("[LaunchFlow] panel swap error: " + ex.Message);
                }
                LogManager.Log("[RevealProbe] panel_swap.total " + ElapsedMs(t).ToString("0.0") + "ms");
            }
            using (PerfTrace.Scope("reveal.release_bgm"))
            {
                long t = System.Diagnostics.Stopwatch.GetTimestamp();
                // This exact reveal is the Bootstrap -> Flash authority handoff.
                // Revoke is requestId-CAS: a newer AS2 intent is never stopped.
                YieldFrontdoorBgm("gameplay_reveal");
                try { CF7Launcher.Tasks.AudioTask.ReleaseBootstrapBgmGate(); }
                catch (Exception ex) { LogManager.Log("[LaunchFlow] release bootstrap BGM gate error: " + ex.Message); }
                LogManager.Log("[RevealProbe] release_bgm " + ElapsedMs(t).ToString("0.0") + "ms");
            }
            using (PerfTrace.Scope("reveal.hotkey_guard"))
            {
                long t = System.Diagnostics.Stopwatch.GetTimestamp();
                try { if (_hotkeyGuardSpawn != null) _hotkeyGuardSpawn(); }
                catch (Exception ex) { LogManager.Log("[LaunchFlow] hotkeyGuardSpawn error: " + ex.Message); }
                LogManager.Log("[RevealProbe] hotkey_guard " + ElapsedMs(t).ToString("0.0") + "ms");
            }
            LogManager.Log("[RevealProbe] DoPerformReveal.total " + ElapsedMs(revealStart).ToString("0.0") + "ms");
            PerfTrace.Mark("launch.reveal_done");
        }

        private bool CanPresentRevealCurtain(string attemptId, int generation, IntPtr root)
        {
            lock (_stateLock)
            {
                if (_state != State.Ready || !_revealPerformed || _resetInFlight
                    || generation != _revealScheduleGeneration
                    || string.IsNullOrEmpty(attemptId)
                    || !string.Equals(attemptId, _currentAttemptId, StringComparison.Ordinal)) return false;
            }
            return _form != null && !_form.IsDisposed && !_form.Disposing
                && !_form.ArenaWorkerMode && !_form.IsShutdownAdmissionClosed && !_form.IsSessionLocked
                && _form.IsHandleCreated && root != IntPtr.Zero && _form.Handle == root
                && _windowManager?.PassiveSessionForeground() == true;
        }

        private void DismissRevealCurtain()
        {
            BootstrapRevealCurtain curtain = System.Threading.Interlocked.Exchange(ref _revealCurtain, null);
            if (curtain == null) return;
            try
            {
                if (curtain.IsDisposed) return;
                if (curtain.InvokeRequired)
                {
                    curtain.BeginInvoke(new Action(curtain.CancelAndDispose));
                }
                else
                {
                    curtain.CancelAndDispose();
                }
            }
            catch { }
        }

        private static double ElapsedMs(long startTimestamp)
        {
            return (System.Diagnostics.Stopwatch.GetTimestamp() - startTimestamp) * 1000.0 / System.Diagnostics.Stopwatch.Frequency;
        }

        // ==================== Phase 2b-ext: Reveal signal receivers ====================

        /// <summary>JS 端发 reveal_ok (片头视频播完/跳过/无片头直通) 触发, 清 JS wait flag 后尝试 reveal.</summary>
        public void OnJsRevealOk()
        {
            lock (_stateLock)
            {
                if (_launchChoice != null)
                {
                    // The intro can finish while a cold reader or the previous projector
                    // is still retiring. Keep that receipt on this one click only.
                    _launchChoice.IntroComplete = true;
                    return;
                }
                if (!_revealWaitingJs)
                {
                    LogManager.Log("[LaunchFlow] OnJsRevealOk: not waiting, ignored");
                    return;
                }
                _revealWaitingJs = false;
                PerfTrace.Mark("launch.js_reveal_ready", "attemptId=" + _currentAttemptId);
                LogManager.Log("[LaunchFlow] OnJsRevealOk: JS reveal cleared");
                TryPerformRevealLocked();
            }
        }

        public void ObserveUiData(UiDataPacket packet)
        {
            if (packet == null || packet.IsLegacy || packet.Pairs == null)
                return;
            bool? finalScene = null;
            string observedAttemptId = null;
            for (int i = 0; i < packet.Pairs.Length; i++)
            {
                string pair = packet.Pairs[i];
                if (pair == null) continue;
                if (pair.StartsWith("s:", StringComparison.Ordinal))
                {
                    string value = pair.Substring(2);
                    if (value == "1") finalScene = true;
                    else if (value == "0") finalScene = false;
                }
                else if (pair.StartsWith("ga:", StringComparison.Ordinal))
                {
                    observedAttemptId = pair.Substring(3);
                }
            }
            if (finalScene != true || string.IsNullOrEmpty(observedAttemptId))
                return;

            string slotKey;
            string mode;
            lock (_stateLock)
            {
                if (_state != State.Ready
                    || _frontdoorMode == null
                    || !_revealWaitingScene
                    || !string.Equals(
                        _currentAttemptId,
                        observedAttemptId,
                        StringComparison.Ordinal))
                    return;
                // Both UiData tees run synchronously inside the socket's connection
                // transition fence. The generation that got this load owns the scene.
                if (_frontdoorMode == "load" && (!_frontdoorEntryDispatched
                    || !IsFrontdoorLoadConnectionCurrent(_frontdoorReadyConnection)))
                    return;
                if (_frontdoorMode == "create" && !_characterCreateDurable)
                {
                    LogManager.Log("[CharacterCreate] scene receipt before durable ignored");
                    return;
                }
                _revealWaitingScene = false;
                slotKey = _pendingSlot;
                mode = _frontdoorMode;
                CancelFrontdoorSceneWatchdogLocked();
                TryPerformRevealLocked();
            }

            PersistLastPlayedOnce(observedAttemptId, slotKey);
            if (mode == "create")
            {
                PostCharacterCreateState(
                    "scene_ready",
                    observedAttemptId,
                    slotKey,
                    null,
                    null,
                    null);
            }
        }

        /// <summary>Flash 帧 81 bootstrap_reveal_ready task handler. attemptId 校验防 stale attempt 干扰.
        /// Phase 2b-ext: 同时往 bootstrap.html 广播 flash_ready, 让前端给跳过按钮加就绪样式 (脉冲发光 + 改文案),
        /// 用户在视频播放中即可直观看到"Flash 已加载好, 随时可跳进游戏". </summary>
        private string HandleBootstrapRevealReady(JObject msg, int generation)
        {
            bool shouldNotifyFrontend = false;
            JObject frontdoorCommand = null;
            lock (_stateLock)
            {
                JObject payload = msg.Value<JObject>("payload");
                string attemptId = payload != null ? payload.Value<string>("attemptId") : null;
                if (attemptId == null) attemptId = msg.Value<string>("attemptId");
                if (attemptId != _currentAttemptId)
                {
                    LogManager.Log("[LaunchFlow] bootstrap_reveal_ready stale attemptId="
                        + (attemptId ?? "null") + " expected=" + _currentAttemptId);
                    return null;
                }
                if (_state == State.Error || _state == State.Resetting)
                {
                    LogManager.Log("[LaunchFlow] bootstrap_reveal_ready ignored in state="
                        + _state);
                    return null;
                }
                if (_frontdoorMode == "load")
                {
                    if (!IsFrontdoorLoadConnectionCurrent(generation)
                        || (_state == State.Ready ? generation != _frontdoorReadyConnection
                            : _passiveLaunchConnection != 0 && generation != _passiveLaunchConnection))
                        return null;
                    _frontdoorTitleConnection = generation;
                }
                // Record the genuine title receipt even if the reveal
                // watchdog already made the host visible.  The watchdog
                // never writes this latch.
                _acceptedTitleAttemptId = attemptId;
                if (_revealWaitingFlash)
                {
                    _revealWaitingFlash = false;
                    CancelFlashRevealWatchdogLocked();
                    shouldNotifyFrontend = true;
                    PerfTrace.Mark("launch.flash_reveal_ready", "attemptId=" + attemptId);
                    LogManager.Log("[LaunchFlow] bootstrap_reveal_ready: Flash reveal cleared");
                }
                else
                {
                    LogManager.Log("[LaunchFlow] bootstrap_reveal_ready: title gate already clear");
                }
                if (_frontdoorMode == "load")
                {
                    TryDispatchFrontdoorLoadLocked();
                    if (_state == State.Error)
                        shouldNotifyFrontend = false;
                }
                else if (_frontdoorTitleCallId == null && _frontdoorMode == "create")
                {
                    _frontdoorTitleCallId = Guid.NewGuid().ToString("N");
                    frontdoorCommand = new JObject
                    {
                        ["task"] = "cmd",
                        ["action"] = "characterCreationSnapshot",
                        ["v"] = 1,
                        ["callId"] = _frontdoorTitleCallId,
                        ["attemptId"] = attemptId,
                        ["slotKey"] = _pendingSlot
                    };
                    ArmCharacterCreateSnapshotTimerLocked(
                        attemptId,
                        _pendingSlot,
                        _frontdoorTitleCallId);
                }
                TryPerformRevealLocked();
            }
            if (frontdoorCommand != null)
                PushFrontdoorCommand(frontdoorCommand);
            if (shouldNotifyFrontend && _form != null && _form.BootstrapPanel != null)
            {
                // 锁外 post, 避免 UI 线程 BeginInvoke 重入 _stateLock
                JObject notify = new JObject();
                notify["type"] = "bootstrap";
                notify["cmd"] = "flash_ready";
                try { _form.BootstrapPanel.PostToWeb(notify.ToString(Newtonsoft.Json.Formatting.None)); }
                catch (Exception ex) { LogManager.Log("[LaunchFlow] flash_ready broadcast error: " + ex.Message); }
            }
            return null;
        }

        private bool IsFrontdoorLoadConnectionCurrent(int generation)
        {
            if (generation == 0)
                return CharacterCreateAs2PushForTests != null;
            return _socketServer != null && _socketServer.TryGetReadyGeneration(out int current)
                && current == generation;
        }

        private void TryDispatchFrontdoorLoadLocked()
        {
            if (_state != State.Ready || _frontdoorMode != "load" || !_revealWaitingScene
                || _frontdoorEntryDispatched || _revealWaitingFlash
                || _form?.IsShutdownAdmissionClosed == true
                || string.IsNullOrEmpty(_pendingSlot) || string.IsNullOrEmpty(_currentAttemptId)
                || _acceptedTitleAttemptId != _currentAttemptId
                || _frontdoorTitleConnection != _frontdoorReadyConnection)
                return;

            int generation = _frontdoorReadyConnection;
            if (!IsFrontdoorLoadConnectionCurrent(generation))
            {
                TransitionToError("frontdoor_entry_connection_changed");
                return;
            }

            string callId = Guid.NewGuid().ToString("N");
            var command = new JObject
            {
                ["task"] = "cmd",
                ["action"] = "frontdoorEnterResolvedSave",
                ["v"] = 1,
                ["callId"] = callId,
                ["attemptId"] = _currentAttemptId,
                ["slotKey"] = _pendingSlot
            };
            Action<JObject> testPush = CharacterCreateAs2PushForTests;
            if (testPush != null)
                testPush(command);
            else if (!_socketServer.TrySendIfGen(command.ToString(Formatting.None) + "\0", generation))
            {
                // A failed write has an unknown delivery result. End this attempt once.
                TransitionToError("frontdoor_entry_send_failed");
                return;
            }

            _frontdoorTitleCallId = callId;
            _frontdoorEntryDispatched = true;
            LogManager.Log($"event=frontdoor_entry_dispatched attempt={_currentAttemptId} generation={generation}");
            MaybeArmFrontdoorSceneWatchdogLocked();
        }

        private void ArmFlashRevealWatchdogLocked(string attemptIdSnap)
        {
            CancelFlashRevealWatchdogLocked();
            _flashRevealWatchdog = new System.Threading.Timer(
                delegate(object _) { OnFlashRevealWatchdogFired(attemptIdSnap); },
                null, _flashRevealWatchdogMs, System.Threading.Timeout.Infinite);
        }

        private void CancelFlashRevealWatchdogLocked()
        {
            if (_flashRevealWatchdog != null)
            {
                try { _flashRevealWatchdog.Dispose(); } catch { }
                _flashRevealWatchdog = null;
            }
        }

        private void OnFlashRevealWatchdogFired(string attemptIdSnap)
        {
            bool degraded = false;
            lock (_stateLock)
            {
                if (_currentAttemptId != attemptIdSnap) return;  // attempt 已切换
                if (_state != State.Ready) return;
                if (!_revealWaitingFlash)
                {
                    CancelFlashRevealWatchdogLocked();
                    if (!_revealPerformed
                        && !_revealWaitingJs
                        && !_revealWaitingScene)
                    {
                        // BeginInvoke may have been accepted and later dropped during
                        // handle teardown, or the initial post may have failed. Retire
                        // that exact reservation and retry through a fresh UI-pump turn.
                        if (_revealScheduled)
                            InvalidateRevealScheduleLocked();
                        LogManager.Log(
                            "[LaunchFlow] reveal next-tick watchdog retry attemptId="
                            + (attemptIdSnap ?? "<null>"));
                        TryPerformRevealLocked();
                    }
                    return;
                }
                if (_frontdoorMode != null && _revealWaitingScene)
                {
                    CancelFlashRevealWatchdogLocked();
                    LogManager.Log("[LaunchFlow] frontdoor title watchdog fired after "
                        + _flashRevealWatchdogMs + "ms; failing closed");
                    PerfTrace.Mark(
                        "launch.frontdoor_title_timeout",
                        "attemptId=" + attemptIdSnap);
                    TransitionToError("frontdoor_title_timeout");
                    return;
                }
                LogManager.Log("[LaunchFlow] Flash reveal watchdog fired after "
                    + _flashRevealWatchdogMs + "ms, force-revealing (SWF 可能未部署 sendRevealReady)");
                _revealWaitingFlash = false;
                degraded = true;
                PerfTrace.Mark("launch.flash_reveal_watchdog", "attemptId=" + attemptIdSnap);
                TryPerformRevealLocked();
            }
            // 列车 C-C5：锁外补发带 degraded 标记的 flash_ready；
            // 正常路径的 flash_ready 不带该字段（web 按缺省 false 处理）。
            if (degraded && _form != null && _form.BootstrapPanel != null)
            {
                JObject notify = new JObject();
                notify["type"] = "bootstrap";
                notify["cmd"] = "flash_ready";
                notify["degraded"] = true;
                try { _form.BootstrapPanel.PostToWeb(notify.ToString(Newtonsoft.Json.Formatting.None)); }
                catch (Exception ex) { LogManager.Log("[LaunchFlow] degraded flash_ready broadcast error: " + ex.Message); }
            }
        }

        /// <summary>
        /// Frontdoor 的场景 deadline 只能从真实入场动作开始计时：普通读档是
        /// frontdoorEnterResolvedSave 已决定派发；新建角色是 durable/localFlush 已被 Host 采信。
        /// snapshot 与玩家编辑草稿期间绝不武装此 timer。
        /// </summary>
        private void MaybeArmFrontdoorSceneWatchdogLocked()
        {
            if (_frontdoorSceneWatchdog != null
                || _state != State.Ready
                || !_revealWaitingScene)
                return;
            bool entryStarted = _frontdoorMode == "load"
                ? _frontdoorEntryDispatched
                : _frontdoorMode == "create" && _characterCreateDurable;
            if (!entryStarted) return;
            string attemptIdSnap = _currentAttemptId;
            _frontdoorSceneWatchdog = new System.Threading.Timer(
                delegate(object _) { OnFrontdoorSceneWatchdogFired(attemptIdSnap); },
                null, _flashRevealWatchdogMs, System.Threading.Timeout.Infinite);
        }

        private void CancelFrontdoorSceneWatchdogLocked()
        {
            if (_frontdoorSceneWatchdog == null) return;
            try { _frontdoorSceneWatchdog.Dispose(); }
            catch { }
            _frontdoorSceneWatchdog = null;
        }

        private void OnFrontdoorSceneWatchdogFired(string attemptIdSnap)
        {
            lock (_stateLock)
            {
                if (!string.Equals(_currentAttemptId, attemptIdSnap, StringComparison.Ordinal)
                    || _state != State.Ready
                    || !_revealWaitingScene)
                    return;
                bool entryStarted = _frontdoorMode == "load"
                    ? _frontdoorEntryDispatched
                    : _frontdoorMode == "create" && _characterCreateDurable;
                if (!entryStarted) return;
                CancelFrontdoorSceneWatchdogLocked();
                LogManager.Log("[LaunchFlow] frontdoor scene watchdog fired after "
                    + _flashRevealWatchdogMs + "ms; failing closed");
                PerfTrace.Mark(
                    "launch.frontdoor_scene_timeout",
                    "attemptId=" + attemptIdSnap);
                TransitionToError("frontdoor_scene_timeout");
            }
        }

        private string HandleSceneInitializationFailed(JObject message)
        {
            // This is a terminal receipt for the exact pending entry, never a ready signal.
            if (message["v"]?.Type != JTokenType.Integer || message.Value<int>("v") != 1
                || message["attemptId"]?.Type != JTokenType.String
                || message["slotKey"]?.Type != JTokenType.String)
                return null;
            lock (_stateLock)
            {
                bool entryStarted = _frontdoorMode == "load"
                    ? _frontdoorEntryDispatched
                    : _frontdoorMode == "create" && _characterCreateDurable;
                if (_state != State.Ready || !_revealWaitingScene || !entryStarted
                    || (_frontdoorMode == "load" && !IsFrontdoorLoadConnectionCurrent(_frontdoorReadyConnection))
                    || string.IsNullOrEmpty(_currentAttemptId) || string.IsNullOrEmpty(_pendingSlot)
                    || !string.Equals(_currentAttemptId, message.Value<string>("attemptId"), StringComparison.Ordinal)
                    || !string.Equals(_pendingSlot, message.Value<string>("slotKey"), StringComparison.Ordinal))
                    return null;
                string detail = message["reason"]?.Type == JTokenType.String
                    ? message.Value<string>("reason") : "unspecified";
                if (detail.Length > 200) detail = detail.Substring(0, 200);
                LogManager.Log("[LaunchFlow] scene initialization failed: " + detail);
                TransitionToError("scene_initialization_failed");
                return null;
            }
        }

        private void TransitionToError(string msg)
        {
            TransitionToErrorCore(msg, allowPrewarmDegrade: true);
        }

        private void TransitionToErrorCore(string msg, bool allowPrewarmDegrade,
            string requestedSlot = null, string cleanupFailure = null)
        {
            CF7Launcher.Tasks.AudioTask.CancelBootstrapBgmGate();
            Process toKill = null;
            State previousState = State.Idle;
            string attemptId = null;
            string pendingSlot = null;
            bool notifyDurableSceneError = false;
            bool restoreFrontdoorBgm = false;
            lock (_stateLock)
            {
                // Phase D Step D7: prewarm 路径走 silent degrade 不入 Error 态.
                // _pendingSlot == null 表示尚未发布槽位。用户已选档的失败由 FailChoice 单独保留。
                // 当前 state ∈ prewarm 活跃集合 (PrewarmHandshakeHeld 也在内, 防 held 状态下 WAIT_* 超时误伤).
                // 确定的 protocol_mismatch 不可通过静默重开自愈，必须直接进入 Error 态。
                if (allowPrewarmDegrade
                    && !string.Equals(msg, "protocol_mismatch", StringComparison.Ordinal)
                    && _pendingSlot == null
                    && (_state == State.Spawning
                        || _state == State.WaitingConnect
                        || _state == State.WaitingHandshake
                        || _state == State.PrewarmHandshakeHeld))
                {
                    DegradePrewarmFailureLocked(msg, true);
                    return;
                }
                CancelWaitTimerLocked();
                CancelZombieTimerLocked();
                CancelFlashRevealWatchdogLocked();
                CancelFrontdoorSceneWatchdogLocked();
                CancelCharacterCreateSnapshotTimerLocked();
                CancelCharacterCreateDefinitiveTimerLocked();
                InvalidateRevealScheduleLocked();
                previousState = _state;
                attemptId = _currentAttemptId;
                // Selection is diagnostic context only. Only the admitted pending slot
                // can authorize DiagnosticPackager to attach actual JSON / SOL files.
                requestedSlot ??= _launchChoice?.Slot;
                pendingSlot = _pendingSlot;
                _launchChoice?.Cancel?.Invoke();
                _launchChoice = null;
                CancelPrewarmDeadlineLocked();
                restoreFrontdoorBgm =
                    ShouldRestoreFrontdoorBgmLocked();
                notifyDurableSceneError = _frontdoorMode == "create"
                    && _characterCreateDurable
                    && _revealWaitingScene;
                // Finding C fix: 进 Error 时同步 kill Flash, 关掉 "launcher 已报 Error 但 Flash 还在
                // 按自己的 60s timeout 等响应" 的 zombie 窗口. 原 Flash 侧 5s timeout 时这个窗口 3s 内
                // 自行收口, 抬到 60s 后不 kill 会留 Flash 持续运行到用户点 Retry 才关.
                // FP20 保留原有快照终止路径。swf2es 按实例请求关闭，等待失败时不再自动重发。
                if (cleanupFailure == null && msg != "dev_projector_exit_unconfirmed" && msg != "flash_exit_unconfirmed")
                    toKill = _currentFlashProcess;
                SetState(State.Error, msg);
            }
            if (restoreFrontdoorBgm)
            {
                EnterFrontdoorBgm(
                    "error_to_frontdoor:" + (msg ?? "unknown"));
            }
            if (notifyDurableSceneError)
            {
                JObject detail = new JObject
                {
                    ["detail"] = msg ?? "unknown",
                    ["error"] = msg != null
                        && msg.IndexOf("timeout", StringComparison.OrdinalIgnoreCase) >= 0
                            ? "timeout"
                            : "load"
                };
                PostCharacterCreateState(
                    "durable_scene_error",
                    attemptId,
                    pendingSlot,
                    null,
                    true,
                    detail);
            }
            string failureReason = "launchflow_error:" + msg;
            string failureDetail = "state=" + previousState
                + " attemptId=" + (attemptId ?? "(null)")
                + " pendingSlot=" + (pendingSlot ?? "(null)")
                + (requestedSlot == null ? "" : " requestedSlot=" + requestedSlot)
                + (cleanupFailure == null ? "" : " cleanupFailure=" + cleanupFailure);
            string failureCode = StartupFailureReporter.CodeForLaunchFlowReason(msg);
            StartupDiagnostics.Failure(failureReason,
                StartupFailureReporter.DetailWithCode(failureCode, failureDetail));

            StartupFailureReport report = StartupFailureReporter.CreateReport(
                _saveCtx != null ? _saveCtx.ProjectRoot : null,
                failureReason,
                failureCode,
                "游戏启动失败",
                failureDetail,
                StartupFailureReporter.RecommendationForLaunchFlowReason(msg),
                pendingSlot,
                _saveCtx != null ? _saveCtx.SwfPath : null,
                _saveCtx != null ? _saveCtx.Locator : null,
                true);
            RunOnUi(delegate
            {
                StartupFailureReporter.ShowReportDialog(_form, report);
            });
            if (toKill != null)
            {
                Process snap = toKill;
                ThreadPool.QueueUserWorkItem(delegate
                {
                    try
                    {
                        if (CF7Launcher.Config.DevSwfBackend.Enabled)
                        {
                            if (!_processManager.TryStopDevelopmentProjector(snap))
                                LogManager.Log("[LaunchFlow] dev_projector_exit_unconfirmed");
                        }
                        else if (!snap.HasExited)
                        {
                            snap.Kill();
                            LogManager.Log("[LaunchFlow] TransitionToError killed Flash pid=" + snap.Id + " (zombie close)");
                        }
                    }
                    catch (Exception ex) { LogManager.Log("[LaunchFlow] TransitionToError kill error: " + ex.Message); }
                });
            }
        }

        // ==================== Router handler（构造期注册）====================

        /// <summary>
        /// Phase D Step D4: async handler. 锁内分支决策 + 状态迁移; 锁外 respond() 同步写 socket.
        /// respond 是 MessageRouter 传入的 gen-bound 回调 (XmlSocketServer asyncRespond 闭包),
        /// 原 connection 已断则底层 TrySendIfGen 自动 drop, GameLaunchFlow 不管 gen.
        ///
        /// 锁边界约束: respond() 不可在 _stateLock 内调用 (它是同步网络写).
        /// TransitionToEmbedding() 必须锁内调 (原子 cancel WAIT_HANDSHAKE + 改 state), 要在 respond 之前发生.
        /// </summary>
        private void HandleBootstrapHandshakeAsync(JObject msg, Action<string> respond)
        {
            string syncJsonToSend = null;
            bool protocolMismatch = false;
            CF7Launcher.Save.SolResolveResult resolvedToSeed = null;
            string slotToSeed = null;
            // C2-β: 同步快路径下若 saveDecision="repairable", 锁外 push repair_required 给 BootstrapPanel JS,
            // 让前端打开修复卡片. 锁内 snapshot 字段, 锁外 PostToWeb (避免 reentrancy).
            JObject repairNotifyForJs = null;
            string repairNotifySlot = null;
            lock (_stateLock)
            {
                if (_prewarmAborting || _state != State.WaitingConnect && _state != State.WaitingHandshake)
                {
                    LogManager.Log("[LaunchFlow] bootstrap_handshake rejected: state=" + _state);
                    syncJsonToSend = "{\"task\":\"bootstrap_handshake\",\"success\":false,\"error\":\"invalid_state\"}";
                }
                else if (!ReadSettingsCapabilities(msg))
                {
                    // Reject before returning a save snapshot, seeding JSON shadow, entering preload,
                    // or holding a prewarm callback. A settings-only read-only fallback cannot protect XP.
                    _heldHandshakeCallback = null;
                    _heldHandshakeReceivedMs = 0;
                    _heldHandshakeGeneration = 0;
                    CancelWaitTimerLocked();
                    CancelPrewarmDeadlineLocked();
                    syncJsonToSend = "{\"task\":\"bootstrap_handshake\",\"success\":false,\"error\":\"protocol_mismatch\"}";
                    protocolMismatch = true;
                }
                else if (_pendingSlot != null)
                {
                    // legacy / prewarm-fast-path: StartGame 已发生 (或 slot 在 handshake 前到达).
                    // 锁内构造 JSON + TransitionToEmbedding, 锁外先提交延迟 shadow 再 respond.
                    syncJsonToSend = BuildHandshakeResponseJsonLocked();
                    if (_resolvedSave != null && _resolvedSave.DeferredShadowSeed)
                    {
                        resolvedToSeed = _resolvedSave;
                        slotToSeed = _pendingSlot;
                    }
                    if (_resolvedSave != null
                        && _resolvedSave.Kind == CF7Launcher.Save.DecisionKind.Repairable
                        && _resolvedSave.CorruptionReport != null)
                    {
                        repairNotifyForJs = (JObject)_resolvedSave.CorruptionReport.DeepClone();
                        repairNotifySlot = _pendingSlot;
                    }
                    TransitionToEmbedding();
                }
                else
                {
                    // prewarm hold path: _pendingSlot == null → park callback 等 StartGame 消费.
                    // 显式 cancel WAIT_HANDSHAKE (held 期间可能跑超时, 一直到 Prewarm deadline 接管).
                    _heldHandshakeCallback = respond;
                    _heldHandshakeReceivedMs = Environment.TickCount64;
                    int heldGeneration;
                    _heldHandshakeGeneration = _socketServer != null
                        && _socketServer.TryGetReadyGeneration(out heldGeneration)
                            ? heldGeneration : 0;
                    CancelWaitTimerLocked();
                    SetState(State.PrewarmHandshakeHeld, "");
                    ArmHeldDeadlineLocked();
                    LogManager.Log("[Prewarm] handshake held, awaiting slot attemptId=" + _currentAttemptId);
                    // syncJsonToSend 保持 null → 锁外不 invoke (callback 留 held, deadline / consume 时 fire)
                }
            }
            if (resolvedToSeed != null && _saveCtx != null && _saveCtx.Resolver != null)
                _saveCtx.Resolver.CommitDeferredShadowSeed(slotToSeed, resolvedToSeed);
            // 锁外 send: state 已经是 Embedding (同步快路径) 或 PrewarmHandshakeHeld (hold 路径),
            // 或已取消超时等待并即将进入 Error (protocol_mismatch 路径).
            if (syncJsonToSend != null && respond != null)
                respond(syncJsonToSend);
            if (protocolMismatch)
            {
                TransitionToErrorCore("protocol_mismatch", allowPrewarmDegrade: false);
                return;
            }
            if (repairNotifyForJs != null && _bootstrapPanel != null)
                NotifyRepairRequiredToJs(repairNotifySlot, repairNotifyForJs);
        }

        /// <summary>
        /// C2-β: 把 SolResolver 的 corruptionReport 通过 BootstrapPanel.PostToWeb 推给 JS,
        /// JS 收到 repair_required 后打开修复卡片 modal, modal 自身再发 cmd=repair_detect 拉完整 plan.
        /// </summary>
        private void NotifyRepairRequiredToJs(string slot, JObject report)
        {
            try
            {
                JObject msg = new JObject();
                msg["type"] = "bootstrap";
                msg["cmd"] = "repair_required";
                msg["slot"] = slot;
                msg["summary"] = report;
                _bootstrapPanel.PostToWeb(msg.ToString(Newtonsoft.Json.Formatting.None));
                LogManager.Log("[LaunchFlow] repair_required posted to JS slot=" + slot);
            }
            catch (Exception ex)
            {
                LogManager.Log("[LaunchFlow] NotifyRepairRequiredToJs threw: " + ex.Message);
            }
        }

        /// <summary>
        /// 必须在 _stateLock 内调用. 原 HandleBootstrapHandshake L374-L392 JSON 组装抽成 helper,
        /// 由同步快路径 (handshake + slot 都已到达) 和 prewarm consume 路径 (StartGame 消费 held) 复用.
        /// </summary>
        private string BuildHandshakeResponseJsonLocked()
        {
            if (_saveCtx?.Archive?.Handoff != null)
                _processManager.MarkSaveDispatch(_currentFlashProcess, _pendingSlot);
            JObject resp = new JObject();
            resp["task"] = "bootstrap_handshake";
            resp["success"] = true;
            resp["attemptId"] = _currentAttemptId;
            resp["savePath"] = _pendingSlot != null ? _pendingSlot : "default";
            if(_settingsAdmission!=null && _settingsBackendV2) {
                resp["settingsProtocol"]=SettingsCanonicalSchema.Protocol;
                resp["settingsAuthority"]=_settingsAdmission.BootstrapMetadata();
            }
            if(_settingsBoundAttempt!=_currentAttemptId) {
                _settingsBoundAttempt=_currentAttemptId;SettingsSourceBound?.Invoke(_settingsAdmission,_settingsBackendV2);
            }

            // Phase C protocol v2: 携带存档决议 + snapshot 下传给 Flash 侧 preload
            resp["protocol"] = 2;
            if (_resolvedSave != null)
            {
                resp["saveDecision"] = _resolvedSave.WireDecision;
                if (_resolvedSave.Snapshot != null)
                    resp["snapshot"] = _resolvedSave.Snapshot;
                if (_resolvedSave.Source != null)
                    resp["snapshotSource"] = _resolvedSave.Source;
                if (_resolvedSave.CorruptDetail != null)
                    resp["corruptDetail"] = _resolvedSave.CorruptDetail;
                // C2-β: saveDecision="repairable" 时携带 corruption 报告.
                //   AS2 据此进 RepairPending 挂起态, 不走 loadAll, 等 launcher 后续 push
                //   task=repair_resolved (载荷 {success, cleanedSnapshot?, forced?}) 再进游戏.
                //   报告字段稳定: { totalFffd, byLayer:{L0,L1,L2,L3},
                //                  items:[{path:[],broken,layer,kind,spot}] }.
                if (_resolvedSave.CorruptionReport != null)
                    resp["corruptionReport"] = _resolvedSave.CorruptionReport;
            }
            return resp.ToString(Newtonsoft.Json.Formatting.None);
        }

        private string HandleBootstrapReady(JObject msg, int generation)
        {
            lock (_stateLock)
            {
                // Flash 消息结构: {task, payload:{attemptId,...}, callId}; 从 payload 读
                JObject payload = msg.Value<JObject>("payload");
                string attemptId = payload != null ? payload.Value<string>("attemptId") : null;
                if (attemptId == null) attemptId = msg.Value<string>("attemptId");  // 兼容顶层
                if (string.IsNullOrEmpty(attemptId) || attemptId != _currentAttemptId || !IsAwaitingLaunchReady(_state))
                {
                    LogManager.Log("[LaunchFlow] bootstrap_ready stale attemptId="
                        + (attemptId ?? "null") + " expected=" + _currentAttemptId);
                    return null;
                }
                if (_passiveLaunchConnection != 0 && (generation != _passiveLaunchConnection
                    || !_socketServer.TryGetReadyGeneration(out int current) || current != generation)) return null;
                if (_settingsAdmission != null && (!_settingsAdmission.Allowed
                    || !_saveCtx.SettingsRecovery.MayWriteCached(_settingsAdmission.Context.Slot)))
                {
                    TransitionToError("settings_recovery_required");
                    return null;
                }
                PerfTrace.Mark("launch.bootstrap_ready", "attemptId=" + attemptId);
                if (_state != State.WaitingGameReady)
                {
                    // 提前到达，按 attemptId 缓存（不变式 #8）
                    _cachedReady[attemptId] = generation;
                    return null;
                }
                TransitionToReady(generation);
                return null;
            }
        }

        // ==================== 事件源回调 ====================

        private void OnEmbedResult(Process flash, string attempt, int connection, bool success)
        {
            lock (_stateLock)
            {
                if (!IsEmbeddingAttemptLocked(flash, attempt) || _passiveLaunchConnection != 0) return;
                if (success) CompleteEmbedLocked();
                else FailEmbedLocked("embed_timeout");
            }
        }

        private bool IsEmbeddingAttemptLocked(Process flash, string attempt) => _state == State.Embedding
            && ReferenceEquals(flash, _currentFlashProcess) && string.Equals(attempt, _currentAttemptId, StringComparison.Ordinal);

        private void OnPassiveEmbedResult(Process flash, string attempt, int connection, CancellationToken ticket,
            WindowManager.EmbedResult result)
        {
            bool IsCurrentTicketLocked()
            {
                if (IsEmbeddingAttemptLocked(flash, attempt) && connection == _passiveLaunchConnection
                    && !ticket.IsCancellationRequested && _passiveEmbeddingCancellation?.Token == ticket)
                    return _form?.IsShutdownAdmissionClosed != true;
                LogManager.Log($"[LaunchFlow] stale passive embed outcome={result} attempt={attempt} generation={connection}");
                return false;
            }

            // A native failure already owns the terminal outcome of this ticket.
            // Do not delay it behind an unrelated in-flight socket write.
            if (result != WindowManager.EmbedResult.Prepared)
            {
                lock (_stateLock)
                    if (IsCurrentTicketLocked())
                        FailEmbedLocked(result == WindowManager.EmbedResult.Failed ? "embed_timeout" : "embed_window_retired");
                return;
            }

            // The transport uses the same connection -> state order for EOF,
            // replacement and every generation-stamped bootstrap message.
            _socketServer.RunWithConnectionTransitionFence(() =>
            {
                lock (_stateLock)
                {
                    if (!IsCurrentTicketLocked()) return false;
                    if (!_socketServer.TryGetReadyGeneration(out int readyGeneration) || readyGeneration != connection)
                    {
                        FailEmbedLocked("embed_socket_replaced");
                        return false;
                    }
                    if (!_windowManager.TryAcceptPassiveBootstrap(ticket, () =>
                    {
                        if (_frontdoorMode == "load" && _windowManager.TryGetPublishedBootstrapCloseTarget(ticket,
                            (uint)flash.Id, out var target))
                            _frontdoorPublication = new(attempt, flash, (uint)flash.Id, connection, ticket, target, Published: true);
                        CompleteEmbedLocked();
                    }))
                    {
                        FailEmbedLocked("embed_publication_invalidated");
                        return false;
                    }
                    return true;
                }
            });
        }

        private bool HasCachedReadyLocked() => _cachedReady.TryGetValue(_currentAttemptId, out int cachedGeneration)
            && (_passiveLaunchConnection == 0 || cachedGeneration == _passiveLaunchConnection);

        private void CompleteEmbedLocked()
        {
            LogManager.Log("[LaunchFlow] OnEmbedResult=True");
            PerfTrace.Mark("launch.embed_result", "success=true");
            if (_resolvedSave != null && _resolvedSave.Kind == CF7Launcher.Save.DecisionKind.Repairable)
            {
                SetState(State.RepairPending, "");
                LogManager.Log("[LaunchFlow] repair pending: gate armed, awaiting user repair decision");
                return;
            }
            SetState(State.WaitingGameReady, "");
            if (HasCachedReadyLocked()) TransitionToReady(_cachedReady[_currentAttemptId]);
            else ArmWaitTimeoutLocked(WAIT_GAME_READY_MS, "game_ready_timeout");
        }

        private void FailEmbedLocked(string reason)
        {
            LogManager.Log("[LaunchFlow] OnEmbedResult=False reason=" + reason);
            PerfTrace.Mark("launch.embed_result", "success=false reason=" + reason);
            TransitionToError(reason);
        }

        /// <summary>
        /// C2-β: BootstrapPanel 修复卡片走完后, RepairCommandHandler 调本方法 push
        /// task=repair_resolved 给 AS2 (载荷 {success, cleanedSnapshot?, forced?}).
        /// AS2 收到后退出 RepairPending 挂起态, 走 loadFromMydata 进游戏 → 自然发 bootstrap_ready
        /// → 状态机自然过 Ready. 本方法不改 launchFlow 状态.
        ///
        /// 调用约束: 需在 RepairPending 等价态 (state=WaitingGameReady, _resolvedSave.Kind=Repairable)
        ///          下调用; 其他 state 下被忽略 (返回 false).
        /// 网络写在锁外完成 (XmlSocketServer.PushToClient 自带 _clientLock).
        /// </summary>
        public bool PushRepairResolved(string taskJson)
        {
            if(_saveCtx?.SettingsRecovery!=null && !_saveCtx.SettingsRecovery.MayWriteCached(_pendingSlot))return false;
            if (string.IsNullOrEmpty(taskJson)) return false;
            // 状态合法性检查 (snapshot, 锁外 write 容忍 _state 在两步之间 race; ReadLoop disconnect
            // 时 PushToClient 内部自检 client 已断 → 静默 false).
            //
            // 状态机转移: RepairPending → WaitingGameReady. 如果 bootstrap_ready 在 RepairPending
            // 期间已被 AS2 抢先发出 (旧 asLoader 不认 saveDecision="repairable") → cache 命中 → 立刻
            // TransitionToReady. 否则武装 WAIT_GAME_READY_MS 超时等 AS2 加载完成.
            bool transitionToReadyImmediately = false;
            int connection;
            string attempt;
            lock (_stateLock)
            {
                bool legal = (_state == State.RepairPending)
                    && _resolvedSave != null
                    && _resolvedSave.Kind == CF7Launcher.Save.DecisionKind.Repairable;
                if (!legal)
                {
                    LogManager.Log("[LaunchFlow] PushRepairResolved rejected: state=" + _state
                        + " saveKind=" + (_resolvedSave != null ? _resolvedSave.Kind.ToString() : "null"));
                    return false;
                }
                connection = _passiveLaunchConnection;
                attempt = _currentAttemptId;
                SetState(State.WaitingGameReady, "");
                if (HasCachedReadyLocked())
                {
                    transitionToReadyImmediately = true;
                }
                else
                {
                    ArmWaitTimeoutLocked(WAIT_GAME_READY_MS, "game_ready_timeout_after_repair");
                }
            }
            if (connection > 0 && !_socketServer.TrySendIfGen(taskJson + "\0", connection))
            {
                lock (_stateLock)
                    if (_state == State.WaitingGameReady && _currentAttemptId == attempt && _passiveLaunchConnection == connection)
                        TransitionToError("embed_socket_disconnected");
                return false;
            }
            if (connection == 0 && _socketServer != null) _socketServer.PushToClient(taskJson);
            if (transitionToReadyImmediately)
            {
                bool CompleteCachedRepair()
                {
                    lock (_stateLock)
                    {
                        if (_state != State.WaitingGameReady || _currentAttemptId != attempt
                            || _passiveLaunchConnection != connection || (connection > 0
                            && (!_socketServer.TryGetReadyGeneration(out int current) || current != connection))
                            || !HasCachedReadyLocked()) return false;
                        TransitionToReady(_cachedReady[attempt]);
                        return true;
                    }
                }
                if (connection > 0) _socketServer.RunWithConnectionTransitionFence(CompleteCachedRepair);
                else CompleteCachedRepair();
            }
            return true;
        }

        /// <summary>
        /// Phase B Step B1: 唯一 Flash 退出真源（原 GuardianForm.TrackFlashProcess watchdog 已去 ForceExit）.
        /// 进程身份校验：ProcessManager 已按 ReferenceEquals 过滤 stale 事件，此处再校验
        /// `exited == _currentFlashProcess` 作为 belt & suspenders——Reset 可能已 null 化 _currentFlashProcess
        /// 或 attempt 已翻篇，此时当前 attempt 不应被 stale Flash 退出信号驱动状态机.
        /// </summary>
        private void OnFlashExitedExternal(Process exited)
        {
            LogManager.Log("[LaunchFlow] OnFlashExitedExternal pid=" + (exited != null ? exited.Id.ToString() : "null"));
            State snapshot;
            lock (_stateLock)
            {
                // 进程身份校验：当前 attempt 没有活 Flash，或 exited 不是当前追踪的进程 → 忽略
                if (_currentFlashProcess == null)
                {
                    LogManager.Log("[LaunchFlow] OnFlashExitedExternal drop: _currentFlashProcess=null");
                    return;
                }
                if (exited != null && !object.ReferenceEquals(exited, _currentFlashProcess))
                {
                    LogManager.Log("[LaunchFlow] OnFlashExitedExternal drop: stale process (expected pid="
                        + _currentFlashProcess.Id + ")");
                    return;
                }
                snapshot = _state;
            }
            switch (snapshot)
            {
                case State.Idle:
                case State.Error:
                case State.Resetting:
                    return;  // 已处理或未启动, 忽略
                case State.Ready:
                    if (_form != null && _form.ArenaWorkerMode)
                    {
                        CancelZombieTimer();
                        _windowManager?.ResetEmbedState();
                        if (!GuardianLifecycle.IsShuttingDown)
                        {
                            lock (_stateLock) { TransitionToError("worker_flash_exited"); }
                        }
                        return;
                    }
                    // Phase 2b-ext: Ready 但 reveal 尚未执行 → 属于"启动阶段"而非"玩家关游戏",
                    // 转 Error 让 BootstrapUI retry; reveal 已执行才视为玩家正常关游戏 ForceExit.
                    bool revealDone;
                    lock (_stateLock) { revealDone = _revealPerformed; }
                    if (!revealDone)
                    {
                        LogManager.Log("[LaunchFlow] Flash exited in Ready state BEFORE reveal → Error (retry path)");
                        CancelZombieTimer();
                        if (_windowManager != null) _windowManager.ResetEmbedState();
                        lock (_stateLock) { TransitionToError("flash_exited_pre_reveal"); }
                        return;
                    }
                    LogManager.Log("[LaunchFlow] Flash exited in Ready state → forcing launcher exit");
                    CancelZombieTimer();
                    if (_form != null)
                    {
                        _form.EmergencyExit(
                            GuardianForm.EmergencyExitReason.FlashExitedReady);
                    }
                    return;
                default:
                    // 活跃启动态 (Spawning/WaitingConnect/WaitingHandshake/Embedding/WaitingGameReady)
                    // → TransitionToError 让 BootstrapUI 保留 Error 态供 retry
                    CancelZombieTimer();
                    // Phase C: launcher 不死但 attempt 换一轮 → 清 WindowManager EmbedPhase（防下一轮吃脏句柄）
                    if (_windowManager != null) _windowManager.ResetEmbedState();
                    lock (_stateLock) { TransitionToError("flash_exited"); }
                    return;
            }
        }

        /// <summary>
        /// Flash socket 断开处理:
        ///   - Phase D Step D8: prewarm 活跃态 (_pendingSlot==null) → DegradePrewarmFailureLocked (invokeCallback=false)
        ///     • Reset 自己关 socket 引发的 DC 被 _prewarmAborting 门闩 + Resetting/Idle 守卫挡住, 不互踩
        ///   - Ready 态: 10s 兜底 zombie timer (Flash Player 20 SA 偶发退出卡死)
        ///   - 其他: 忽略
        /// 按 _currentAttemptId 快照隔离: retry 后快照失配即放弃判定, 防误杀新 attempt.
        /// </summary>
        private void OnSocketClientDisconnected(int closedGeneration)
        {
            string attemptSnapshot = null;
            int genSnapshot = 0;
            bool armedZombie = false;
            int currentGeneration = _socketServer.CurrentGeneration;
            lock (_stateLock)
            {
                SocketDisconnectDisposition disposition = ClassifySocketDisconnect(
                    closedGeneration, currentGeneration, _state, _pendingSlot == null,
                    _prewarmAborting, _passiveLaunchConnection);
                if (disposition == SocketDisconnectDisposition.Ignore)
                {
                    if (closedGeneration > 0 && currentGeneration > closedGeneration)
                    {
                        LogManager.Log("[LaunchFlow] superseded socket disconnect ignored closedGen="
                            + closedGeneration + " currentGen=" + currentGeneration
                            + " state=" + _state);
                    }
                    return;
                }

                if (disposition == SocketDisconnectDisposition.FailPassiveEmbedding)
                {
                    TransitionToError(currentGeneration == closedGeneration
                        ? "embed_socket_disconnected" : "embed_socket_replaced");
                    return;
                }

                // Held callback is bound to the disconnected generation.  Keeping it would make
                // the replacement handshake hit invalid_state, then make StartGame send its
                // success response into the dead socket.  Preserve the prewarm attempt/deadline,
                // but return to the state in which the replacement generation can claim ready and
                // install a fresh gen-bound callback.
                if (disposition == SocketDisconnectDisposition.RestartPrewarmHandshake)
                {
                    CancelHeldDeadlineLocked();
                    _heldHandshakeCallback = null;
                    _heldHandshakeReceivedMs = 0;
                    _heldHandshakeGeneration = 0;
                    _settingsBackendV2 = false;
                    CancelWaitTimerLocked();
                    SetState(State.WaitingConnect, "");
                    ArmWaitTimeoutLocked(WAIT_CONNECT_MS, "socket_replacement_ready_timeout");
                    LogManager.Log("[Prewarm] replacement invalidated held handshake; awaiting new generation"
                        + " closedGen=" + closedGeneration + " currentGen=" + currentGeneration);
                    return;
                }

                // 真正外部断线 + prewarm 活跃态 → silent degrade (invokeCallback=false).
                // A replacement disconnect is classified Ignore because XmlSocket reserves the
                // next generation before publishing the old generation's disconnect.
                if (disposition == SocketDisconnectDisposition.DegradePrewarm)
                {
                    DegradePrewarmFailureLocked("socket_disconnected", false);
                    return;
                }

                // Ready EOF or replacement: arm until a current generation becomes business-ready.
                // Replacement accept alone is not health: GetStream/install can fail, or a socket
                // can stay connected forever without delivering its first business message.
                attemptSnapshot = _currentAttemptId;
                CancelZombieTimerLocked();  // 防多次断连累积 + 让前一轮 callback 的 gen 校验失配
                _zombieGen++;
                genSnapshot = _zombieGen;
                object payload = new ZombiePayload(attemptSnapshot, genSnapshot);
                _zombieTimer = new System.Threading.Timer(ZombieTimerCallback, payload, 10000, System.Threading.Timeout.Infinite);
                armedZombie = true;
            }
            if (armedZombie)
            {
                LogManager.Log("[LaunchFlow] socket disconnected in Ready, armed zombie timer attempt="
                    + attemptSnapshot + " gen=" + genSnapshot);
            }
        }

        internal enum SocketDisconnectDisposition
        {
            Ignore,
            RestartPrewarmHandshake,
            DegradePrewarm,
            ArmReadyZombie,
            FailPassiveEmbedding
        }

        private static bool IsAwaitingLaunchReady(State state) =>
            state is State.Embedding or State.WaitingGameReady or State.RepairPending;

        internal static SocketDisconnectDisposition ClassifySocketDisconnect(
            int closedGeneration, int currentGeneration, State state,
            bool pendingSlotIsNull, bool prewarmAborting, int passiveEmbeddingConnection = 0)
        {
            if (closedGeneration <= 0 || currentGeneration < closedGeneration)
                return SocketDisconnectDisposition.Ignore;
            if (prewarmAborting || state == State.Resetting || state == State.Idle)
                return SocketDisconnectDisposition.Ignore;

            if (IsAwaitingLaunchReady(state) && closedGeneration == passiveEmbeddingConnection)
                return SocketDisconnectDisposition.FailPassiveEmbedding;

            // XmlSocket reserves the replacement generation before publishing the old
            // disconnect.  The callback is totally ordered before replacement ready.
            if (currentGeneration > closedGeneration)
            {
                if (pendingSlotIsNull && state == State.PrewarmHandshakeHeld)
                    return SocketDisconnectDisposition.RestartPrewarmHandshake;
                if (state == State.Ready)
                    return SocketDisconnectDisposition.ArmReadyZombie;
                return SocketDisconnectDisposition.Ignore;
            }

            if (pendingSlotIsNull
                && (state == State.Spawning || state == State.WaitingConnect
                    || state == State.WaitingHandshake
                    || state == State.PrewarmHandshakeHeld))
                return SocketDisconnectDisposition.DegradePrewarm;
            return state == State.Ready
                ? SocketDisconnectDisposition.ArmReadyZombie
                : SocketDisconnectDisposition.Ignore;
        }

        private class ZombiePayload
        {
            public readonly string Attempt;
            public readonly int Gen;
            public ZombiePayload(string a, int g) { Attempt = a; Gen = g; }
        }

        private void ZombieTimerCallback(object state)
        {
            ZombiePayload payload = state as ZombiePayload;
            if (payload == null) return;
            Process flashAtCheck;
            lock (_stateLock)
            {
                // 三层校验:
                if (payload.Gen != _zombieGen)
                {
                    LogManager.Log("[LaunchFlow] zombie timer stale gen (" + payload.Gen + " vs " + _zombieGen + "), drop");
                    return;
                }
                if (payload.Attempt != _currentAttemptId)
                {
                    LogManager.Log("[LaunchFlow] zombie timer stale attempt, drop");
                    return;
                }
                if (_state != State.Ready)
                {
                    LogManager.Log("[LaunchFlow] zombie timer state changed to " + _state + ", drop");
                    return;
                }
                // A TCP accept is insufficient: a replacement may be installed but never send a
                // business frame.  Only the socket server's atomic current-generation ready claim
                // proves that GameLaunchFlow communication recovered.
                int readyGeneration;
                if (_socketServer != null && _socketServer.TryGetReadyGeneration(out readyGeneration))
                {
                    LogManager.Log("[LaunchFlow] zombie timer fired but socket business-ready gen="
                        + readyGeneration + ", drop");
                    if (_zombieTimer != null)
                    {
                        try { _zombieTimer.Dispose(); } catch { }
                        _zombieTimer = null;
                    }
                    return;
                }
                flashAtCheck = _currentFlashProcess;
            }
            bool shouldKill = false;
            try { if (flashAtCheck != null && !flashAtCheck.HasExited) shouldKill = true; }
            catch { }
            if (shouldKill)
            {
                LogManager.Log("[LaunchFlow] Flash zombie detected (socket disconnected 10s, process alive, no reconnect) → emergency exit");
                if (_form != null)
                {
                    _form.EmergencyExit(
                        GuardianForm.EmergencyExitReason.FlashZombieWatchdog);
                }
            }
        }

        /// <summary>锁内或锁外均可调用; 锁内调用者用 CancelZombieTimerLocked 避免重入开销.</summary>
        private void CancelZombieTimer()
        {
            lock (_stateLock) { CancelZombieTimerLocked(); }
        }

        /// <summary>
        /// 锁内调用. 不改 _zombieGen (由 arm 专用); 递增 gen 会误废将来 arm 的 callback.
        /// Dispose 后 gen 仍当前值, 已入队的旧回调进 callback 时会看到 gen 不变但 _zombieTimer==null;
        /// 回调自身不用 _zombieTimer 做 gate, 它靠 payload.Gen vs _zombieGen 校验 — 所以
        /// 如果 Cancel 后没再 arm 新 timer, 旧回调 gen 等于当前 gen, 需要额外机制阻断.
        /// 实现: 让 Cancel 也递增 gen (即 invalidation token), 新的 arm 再 ++ 一次.
        /// </summary>
        private void CancelZombieTimerLocked()
        {
            if (_zombieTimer != null)
            {
                try { _zombieTimer.Dispose(); } catch { }
                _zombieTimer = null;
                _zombieGen++;  // invalidation: 已入队的旧 callback 看到 gen 错位即 drop
            }
        }

        // ==================== Wait state timeout (不变式 #17) ====================

        /// <summary>
        /// 锁内调用. 在进入 Waiting* 状态后 arm 一次性 timer; 超时触发 TransitionToError.
        /// 快照 (_timerGen, _currentAttemptId); 触发回调时双重校验, 错位即 DROP.
        /// </summary>
        private void ArmWaitTimeoutLocked(int timeoutMs, string reason)
        {
            CancelWaitTimerLocked();
            int genSnap = _timerGen;
            string attemptSnap = _currentAttemptId;
            _waitTimer = new System.Threading.Timer(delegate(object payload)
            {
                lock (_stateLock)
                {
                    if (_timerGen != genSnap) return;           // 状态已变, stale
                    if (_currentAttemptId != attemptSnap) return;  // attempt 已变
                    LogManager.Log("[LaunchFlow] wait timeout: " + reason + " (gen=" + genSnap + ")");
                    TransitionToError(reason);
                }
            }, null, timeoutMs, System.Threading.Timeout.Infinite);
        }

        private void CancelWaitTimerLocked()
        {
            if (_waitTimer != null)
            {
                try { _waitTimer.Dispose(); } catch { }
                _waitTimer = null;
            }
        }

        // ==================== 基础设施 ====================

        /// <summary>必须在 _stateLock 内调用。广播 OnStateChanged 在锁外触发（UI 线程）。
        /// Phase D Step D11: silentAtEmit 在此处 (仍持 _stateLock) 快照并随事件下发,
        /// 避免 subscriber 通过 BeginInvoke 延迟执行时 re-read live 状态 — 队列里的旧 Spawning
        /// 事件在 _pendingSlot 已翻非空时会被误判为 non-silent, 导致静默承诺破绽.
        ///
        /// silentAtEmit = (_pendingSlot == null) && (_prewarmAborting || next ∈ prewarm 活跃集).
        /// _prewarmAborting=true 的 teardown 窗口必须包含 (否则 Reset 入口立刻 SetState(Resetting)
        /// → silentAtEmit 会被算 false → UI 闪 running badge + 编辑器只读).
        /// </summary>
        private void SetState(State next, string msg)
        {
            State prev = _state;
            if (prev == State.Embedding && next != State.Embedding)
            {
                if (_passiveEmbeddingCancellation != null)
                {
                    CancellationToken ticket = _passiveEmbeddingCancellation.Token;
                    _passiveEmbeddingCancellation.Cancel();
                    _windowManager.CancelPassiveBootstrapPublication(ticket, "launch_" + next.ToString().ToLowerInvariant());
                    _passiveEmbeddingCancellation.Dispose();
                }
                _passiveEmbeddingCancellation = null;
            }
            if (IsAwaitingLaunchReady(prev) && !IsAwaitingLaunchReady(next))
            {
                _passiveLaunchConnection = 0;
                _cachedReady.Clear();
            }
            _state = next;
            _timerGen++;
            LogManager.Log("[LaunchFlow] " + prev + " -> " + next
                + (string.IsNullOrEmpty(msg) ? "" : " (" + msg + ")"));
            PerfTrace.Counter("launch.state." + next.ToString());
            PerfTrace.Mark("launch.state",
                prev.ToString() + "->" + next.ToString()
                + (string.IsNullOrEmpty(msg) ? "" : " " + msg));
            Action<string, string, bool> handler = OnStateChanged;
            if (handler != null)
            {
                string stateName = next.ToString();
                string msgCopy = msg;
                bool silentAtEmit = (_pendingSlot == null) && (
                       (next == State.Idle && _recyclingPrewarm && _launchChoice != null)
                    || _prewarmAborting
                    || next == State.Spawning
                    || next == State.WaitingConnect
                    || next == State.WaitingHandshake
                    || next == State.PrewarmHandshakeHeld
                );
                RunOnUi(delegate
                {
                    try { handler(stateName, msgCopy, silentAtEmit); }
                    catch (Exception ex) { LogManager.Log("[LaunchFlow] OnStateChanged error: " + ex.Message); }
                });
            }
        }

        // ==================== Phase A Step A3a: 稳定 UI dispatcher ====================
        // 契约（strict）:
        //   - 永不在后台线程直跑 action（WinForms 严禁跨线程 UI 调用）
        //   - 无 target / target 已 dispose → drop + log
        //   - target 存在但句柄未创建 → 入 pending 队列，等 HandleCreated 事件 flush
        //   - BeginInvoke 失败 → drop + log（不 fallback 直跑）
        //
        // 为什么不保留原"直跑"兜底：单 Form + panel + async teardown / OnFormClosing 下，
        // "句柄未创建 / 已 dispose" 从边角变成正常路径；直跑会随机崩。
        private void RunOnUi(Action action)
        {
            if (action == null) return;
            Control target = _bootstrapPanel != null ? (Control)_bootstrapPanel : (Control)_form;
            if (target == null)
            {
                LogManager.Log("[LaunchFlow] RunOnUi drop: no target");
                return;
            }
            if (target.IsDisposed)
            {
                LogManager.Log("[LaunchFlow] RunOnUi drop: target disposed");
                return;
            }
            if (!target.IsHandleCreated)
            {
                EnqueuePendingUi(target, action);
                return;
            }
            if (target.InvokeRequired)
            {
                try { target.BeginInvoke(action); return; }
                catch (ObjectDisposedException) { LogManager.Log("[LaunchFlow] RunOnUi drop: disposed mid-invoke"); return; }
                catch (InvalidOperationException) { LogManager.Log("[LaunchFlow] RunOnUi drop: invalid invoke"); return; }
            }
            try { action(); }
            catch (Exception ex) { LogManager.Log("[LaunchFlow] RunOnUi error: " + ex.Message); }
        }

        /// <summary>
        /// Dispatches an action onto the next UI message-pump turn even when the
        /// caller is already on the UI thread.  Use this when the action may retire
        /// the control that originated the current callback.
        /// </summary>
        private bool RunOnUiNextTick(Action action)
        {
            if (action == null) return false;
            Func<Action, bool> testDispatcher =
                RevealNextTickDispatcherForTests;
            if (testDispatcher != null)
            {
                try { return testDispatcher(action); }
                catch (Exception ex)
                {
                    LogManager.Log(
                        "[LaunchFlow] RunOnUiNextTick test dispatcher failed: "
                        + ex.Message);
                    return false;
                }
            }
            // BootstrapPanel is deliberately retired by this callback. Dispatch
            // through the long-lived owner Form so the event source never owns the
            // message that disposes it.
            Control target = _form;
            if (target == null)
            {
                if (_bootstrapPanel == null)
                {
                    // Headless hosts have neither a WebView event source nor a UI
                    // pump to retire. Preserve their synchronous lifecycle semantics;
                    // production Bootstrap always supplies the owner Form.
                    try
                    {
                        action();
                        return true;
                    }
                    catch (Exception ex)
                    {
                        LogManager.Log(
                            "[LaunchFlow] RunOnUiNextTick headless dispatch failed: "
                            + ex.Message);
                        return false;
                    }
                }
                LogManager.Log("[LaunchFlow] RunOnUiNextTick drop: no target");
                return false;
            }
            if (target.IsDisposed)
            {
                LogManager.Log("[LaunchFlow] RunOnUiNextTick drop: target disposed");
                return false;
            }
            if (!target.IsHandleCreated)
            {
                EnqueuePendingUi(target, action);
                return true;
            }
            try
            {
                target.BeginInvoke(action);
                return true;
            }
            catch (ObjectDisposedException)
            {
                LogManager.Log("[LaunchFlow] RunOnUiNextTick drop: disposed mid-invoke");
                return false;
            }
            catch (InvalidOperationException)
            {
                LogManager.Log("[LaunchFlow] RunOnUiNextTick drop: invalid invoke");
                return false;
            }
        }

        /// <summary>
        /// 句柄未创建时的 action 进入 pending 队列，HandleCreated 事件 flush；HandleDestroyed drop。
        /// 容量上限 PENDING_UI_ACTIONS_MAX 防内存泄漏。
        /// </summary>
        private void EnqueuePendingUi(Control target, Action action)
        {
            lock (_pendingUiActions)
            {
                if (_pendingUiActions.Count >= PENDING_UI_ACTIONS_MAX)
                {
                    // 丢最早的；优先保留较新的状态广播
                    _pendingUiActions.Dequeue();
                    LogManager.Log("[LaunchFlow] RunOnUi pending queue full, dropped oldest");
                }
                _pendingUiActions.Enqueue(action);

                if (!_pendingUiHooked)
                {
                    _pendingUiHooked = true;
                    target.HandleCreated += OnTargetHandleCreated;
                    target.HandleDestroyed += OnTargetHandleDestroyed;
                }
            }
        }

        private void OnTargetHandleCreated(object sender, EventArgs e)
        {
            Control target = sender as Control;
            if (target == null) return;
            Action[] drain;
            lock (_pendingUiActions)
            {
                drain = _pendingUiActions.ToArray();
                _pendingUiActions.Clear();
            }
            foreach (Action a in drain)
            {
                try { target.BeginInvoke(a); }
                catch (Exception ex) { LogManager.Log("[LaunchFlow] pending flush error: " + ex.Message); }
            }
        }

        private void OnTargetHandleDestroyed(object sender, EventArgs e)
        {
            int dropped;
            lock (_pendingUiActions)
            {
                dropped = _pendingUiActions.Count;
                _pendingUiActions.Clear();
            }
            if (dropped > 0)
                LogManager.Log("[LaunchFlow] RunOnUi pending drop on HandleDestroyed count=" + dropped);
        }
    }
}
