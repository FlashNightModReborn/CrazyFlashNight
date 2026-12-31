using System;
using CF7Launcher.Guardian.InputOwnership;
using Newtonsoft.Json.Linq;
using CF7Launcher.Guardian;
using CF7Launcher.Guardian.HitNumbers;
using CF7Launcher.Guardian.WorldCompositor;
using CF7Launcher.V8;

namespace CF7Launcher.Tasks
{
    /// <summary>
    /// 处理 Flash 每帧发送的 frame 消息。
    /// 包含摄像头状态（cam）、可选的伤害数字数据（hn）和可选的 FPS 数据。
    ///
    /// 快车道路径（主路径）：
    ///   XmlSocketServer 前缀检测 → HandleRaw(cam, hn, fps)
    ///     绕过 MessageRouter / JObject.Parse，零 GC 分配
    ///
    /// JSON 回退路径（兼容）：
    ///   MessageRouter → Handle(JObject)
    ///     Phase 1 期间保留，确认快车道稳定后由 Phase 3 移除
    ///
    /// 伤害数字调用链：C# span parser → bounded-lifetime reducer → latest-wins overlay。
    /// V8 仅保留 GameInput DFA，不再参与伤害数字状态或渲染描述符。
    /// </summary>
    public partial class FrameTask
    {
        private readonly V8Runtime _v8;
        private readonly HitNumberOverlay _overlay;
        private readonly HitNumberRuntime _hitNumberRuntime;
        private readonly object _hitNumberLock = new object();
        private readonly FpsRingBuffer _fpsBuffer;
        private PerfDecisionEngine _decisionEngine; // 可空，Phase 1 之前为 null
        private CF7Launcher.Bus.XmlSocketServer _socket;
        private Action<int> _hitNumberReady, _hitNumberDisconnected;
        private int _hitNumberConnectionGeneration;
        private Action<string> _uiDataHandler; // combo hints → WebView2
        internal Action<float,float,float> WeatherCameraObserved;
        internal Action<BulletVisualFrame,float,float,float> BulletVisualObserved;
        internal Action<ProjectileFrameRejection> BulletVisualRejected;
        internal Action BulletVisualCleared;
        private BulletVisualShadow _bulletVisualShadow;
        private int _bulletVisualStyleCount;
        private readonly object _combatFxLock=new object();
        private CombatFxCatalog _combatFxCatalog;
        private CombatFxEngine _combatFxEngine;
        private int _combatFxGeneration=-1,_minimumCombatFxEpoch,_combatFxLogFrames;
        internal Action<CombatFxDrawFrame,float,float,float> CombatFxObserved;
        internal Action<CombatFxEvents,int> CombatFxEventsReady;
        internal Action CombatFxRejected,CombatFxCleared;
        private int _shakeUiGeneration;
        private int _maxShakeProfile = WorldShakeCatalog.DefaultProfileCount;
        internal Action<bool> WorldShakePauseObserved;
        internal Action<CombatFxShakeImpulse[],float,float,float> WorldShakeObserved;
        internal Action WorldShakeCleared;
        internal Action VisualFrameStarted,VisualFrameCompleted;
        private volatile bool _stopped;

        public FpsRingBuffer FpsBuffer { get { return _fpsBuffer; } }

        public void SetDecisionEngine(PerfDecisionEngine engine)
        {
            _decisionEngine = engine;
        }

        public void SetSocket(CF7Launcher.Bus.XmlSocketServer socket)
        {
            if (ReferenceEquals(_socket, socket)) return;
            if (_socket != null)
            {
                _socket.OnClientReadyForGeneration -= _hitNumberReady;
                _socket.OnClientDisconnectedForGeneration -= _hitNumberDisconnected;
                if(_hitNumberConnectionGeneration>0) {
                    _fpsBuffer.NotifyConnectionDisconnected(_hitNumberConnectionGeneration);
                    _decisionEngine?.ResetRenderSource();
                }
            }
            _socket = socket;
            _hitNumberConnectionGeneration = 0;
            if (_socket != null)
            {
                var owner = socket;
                _hitNumberReady = generation =>
                {
                    if (_stopped || !ReferenceEquals(_socket, owner)) return;
                    HitNumberRuntimeSnapshot reset;
                    lock (_hitNumberLock)
                    {
                        if (generation <= _hitNumberConnectionGeneration) return;
                        _hitNumberConnectionGeneration = generation;
                        reset = _hitNumberRuntime.ResetHealing();
                    }
                    _fpsBuffer.NotifyConnectionReady(generation);
                    _decisionEngine?.ResetRenderSource();
                    _overlay?.UpdateFrame(reset);
                    PublishHitNumberSourceState();
                    owner.TrySendIfGen("Pv3\0", generation);
                };
                _hitNumberDisconnected = generation =>
                {
                    if (_stopped || !ReferenceEquals(_socket, owner)) return;
                    HitNumberRuntimeSnapshot reset;
                    lock (_hitNumberLock)
                    {
                        if (generation != _hitNumberConnectionGeneration) return;
                        reset = _hitNumberRuntime.ResetHealing();
                    }
                    _fpsBuffer.NotifyConnectionDisconnected(generation);
                    _decisionEngine?.ResetRenderSource();
                    _overlay?.UpdateFrame(reset);
                };
                _socket.OnClientReadyForGeneration += _hitNumberReady;
                _socket.OnClientDisconnectedForGeneration += _hitNumberDisconnected;
                StartPerfTelemetry();
            }
        }

        public void SetUiDataHandler(Action<string> handler)
        {
            _uiDataHandler = handler;
        }

        public FrameTask(V8Runtime v8, HitNumberOverlay overlay)
        {
            _v8 = v8;
            _overlay = overlay;
            _hitNumberRuntime = new HitNumberRuntime();
            _fpsBuffer = new FpsRingBuffer(600);
        }

        /// <summary>停止处理帧数据。在退出前调用，防止推送到已 disposed 的 overlay。</summary>
        public void Stop()
        {
            _stopped = true;
            StopPerfTelemetry();
            _bulletVisualShadow?.Reset();
            ResetProjectileVisuals();
            lock(_combatFxLock) { _combatFxEngine?.Reset();CombatFxCleared?.Invoke(); }
            if (_socket != null)
            {
                _socket.OnClientReadyForGeneration -= _hitNumberReady;
                _socket.OnClientDisconnectedForGeneration -= _hitNumberDisconnected;
            }
            _socket = null;
        }

        internal void ConfigureBulletVisualShadow(BulletVisualCatalog catalog)
        {
            _bulletVisualShadow = catalog == null ? null : new BulletVisualShadow(catalog);
            _bulletVisualStyleCount = catalog?.Styles.Count ?? 0;
        }

        internal void ResetBulletVisualShadowForGeneration(int generation) =>
            _bulletVisualShadow?.ResetIfGeneration(generation);

        internal void ConfigureCombatFx(CombatFxCatalog catalog, WorldShakeCatalog shakeCatalog = null)
        {
            lock(_combatFxLock) {
                _combatFxCatalog=catalog;_combatFxEngine=catalog==null?null:new CombatFxEngine(catalog);
                _combatFxEngine?.ConfigureVisualBudget(_nativeVisualBudget);
                _maxShakeProfile=shakeCatalog?.MaxProfileId ?? WorldShakeCatalog.DefaultProfileCount;
            }
        }
        internal void ResetCombatFxForGeneration(int generation)
        {
            lock(_combatFxLock) {
                if(generation<=0 || generation<_combatFxGeneration || generation<_shakeUiGeneration) return;
                _shakeUiGeneration=generation+1;
                WorldShakeCleared?.Invoke();
                _combatFxEngine?.Reset();_combatFxGeneration=generation+1;_minimumCombatFxEpoch=0;
                CombatFxCleared?.Invoke();
            }
        }
        internal void ObserveShakePauseUi(string uiPayload,int connectionGeneration)
        {
            if (_stopped || string.IsNullOrEmpty(uiPayload) || connectionGeneration <= 0) return;
            lock (_combatFxLock)
            {
                if (connectionGeneration < _combatFxGeneration || connectionGeneration < _shakeUiGeneration) return;
                _shakeUiGeneration = connectionGeneration;
                ReadOnlySpan<char> remaining = uiPayload.AsSpan();
                while (!remaining.IsEmpty)
                {
                    int separator = remaining.IndexOf('|');
                    ReadOnlySpan<char> segment = separator < 0 ? remaining : remaining[..separator];
                    if (segment.SequenceEqual("p:1")) WorldShakePauseObserved?.Invoke(true);
                    else if (segment.SequenceEqual("p:0")) WorldShakePauseObserved?.Invoke(false);
                    if (separator < 0) break;
                    remaining = remaining[(separator + 1)..];
                }
            }
        }

        private void ObserveCombatFx(string payload,int generation,HitNumberCamera camera)
        {
            lock(_combatFxLock) {
                if(_combatFxEngine==null || generation<_combatFxGeneration || generation<_shakeUiGeneration) return;
                if(!CombatFxFrame.TryParse(payload,_combatFxCatalog,out CombatFxFrame frame,_maxShakeProfile)) {
                    CombatFxRejected?.Invoke();LogManager.Log("event=combat_fx_frame_rejected");return;
                }
                if(generation>_combatFxGeneration) _minimumCombatFxEpoch=0;
                if(frame.Epoch<_minimumCombatFxEpoch) return;
                _combatFxGeneration=generation;
                if(!_combatFxEngine.Apply(frame,generation)) return;
                if (frame.Paused) WorldShakePauseObserved?.Invoke(true);
                else if (frame.Shakes.Length > 0)
                    WorldShakeObserved?.Invoke(frame.Shakes,camera.OffsetX,camera.OffsetY,camera.Scale);
                SceneLightClockObserved?.Invoke(frame.GameTick,frame.Paused);
                CombatFxDrawFrame draw=_combatFxEngine.BuildDraw();
                CombatFxObserved?.Invoke(draw,camera.OffsetX,camera.OffsetY,camera.Scale);
                CombatFxEvents events=_combatFxEngine.TakeEvents();
                if(events!=null) CombatFxEventsReady?.Invoke(events,generation);
                if(++_combatFxLogFrames>=60) {
                    _combatFxLogFrames=0;
                    if(draw?.Count>0) LogManager.Log("event=combat_fx_frame epoch="+frame.Epoch
                        +" casings="+draw.CasingCount+" muzzles="+(draw.Count-draw.CasingCount-draw.ImpactCount)
                        +" impacts="+draw.ImpactCount+" lights="+draw.LightCount
                        +" dropped="+_combatFxEngine.Dropped+" impactDropped="+_combatFxEngine.ImpactDropped
                        +" lightDropped="+_combatFxEngine.LightDropped);
                }
            }
        }

        public void ConfigureHitNumbers(string mode, int worldRowLimit)
        {
            if (_stopped) return;
            HitNumberRuntimeSnapshot snapshot;
            lock (_hitNumberLock)
            {
                snapshot = _hitNumberRuntime.Configure(
                    HitNumberRuntimeOptions.FromPreferences(mode, worldRowLimit));
            }
            _overlay?.UpdateFrame(snapshot);
            PublishHitNumberSourceState();
        }

        public void PublishHitNumberSourceState()
        {
            if (_stopped || _socket == null || !_socket.IsClientReady) return;
            bool enabled;
            lock (_hitNumberLock) enabled = _hitNumberRuntime.Options.SourceEnabled;
            _socket.PushToClient(enabled ? "H1" : "H0");
            // 独立能力门：旧Flash忽略Hh，新Flash接旧Host默认不发送治疗。
            _socket.PushToClient(enabled ? "Hh1" : "Hh0");
        }

        /// <summary>
        /// 设置 Web 面板按需读取的场景级伤害对账页。读取与帧 reducer 共用同一把锁，
        /// 不让 Web 请求观察到半批次数据；日志分页不经过 Flash，也不占用战斗键。
        /// </summary>
        public JObject BuildHitNumberLedgerPage(int offset, int limit)
        {
            lock (_hitNumberLock)
                return _hitNumberRuntime.BuildLedgerPage(offset, limit);
        }

        /// <summary>
        /// 加载搓招模组 DFA 数据（由 D 前缀触发）。
        /// </summary>
        private readonly object _versionedInputLock=new();
        private SessionInputAuthority _inputAuthority;
        internal void BindInputAuthority(SessionInputAuthority authority)
        {
            _inputAuthority=authority;
            authority.V8Cancellation+=SettleV8;
        }
        private void SettleV8(InputCancel ticket,string reason)
        {
            lock(_versionedInputLock) {
                if(!_inputAuthority.IsWaiting(ticket,InputParticipant.V8))return;
                try {
                    if(_v8.CancelInput(reason))_inputAuthority.Acknowledge(ticket,InputParticipant.V8);
                } catch(Exception e) {LogManager.Log("event=r1_v8_cancel_unsettled reason="+e.Message);}
            }
        }
        private void HandleVersionedInput(string wire,int generation)
        {
            if(_inputAuthority==null || !VersionedComboFrame.TryParse(wire,out var f))return;
            lock(_versionedInputLock) {
                if(!_inputAuthority.BeginCombo(f,generation))return;
                try {
                    int atomCount=f.Atoms=="-" ? 0 : 1+System.Linq.Enumerable.Count(f.Atoms,ch=>ch==';');
                    if(atomCount>0)
                        LogManager.Log($"event=r1_v8_frame inputFrameSeq={f.Frame} normalizedAtomCount={atomCount} dfaTimerSteps=1 maskDiffDuplicateEdges=0 {f.Wire}");
                    string json=_v8.ProcessVersionedFrame(f);
                    if(json==null){_inputAuthority.EndComboFrame(f,"v8_unavailable");return;}
                    if(json.Length==0){_inputAuthority.EndComboFrame(f);return;}
                    var k=JObject.Parse(json);
                    if(k["commandSeq"]?.Type!=JTokenType.Integer || k["cmdId"]?.Type!=JTokenType.Integer) {
                        _inputAuthority.EndComboFrame(f,"combo_result_invalid");return;
                    }
                    int seq=(int)k["commandSeq"], id=(int)k["cmdId"];
                    string name=k.Value<string>("cmdName")??"", typed=k.Value<string>("typed")??"";
                    string hints=k.Value<string>("hintsJson")??"[]";
                    hints=hints.Replace("|","\\u007c");
                    string payload=$"{seq}|{id}|{Uri.EscapeDataString(name)}|{Uri.EscapeDataString(typed)}|{hints}";
                    if(_inputAuthority.CompleteCombo(f,payload)) {
                        if(atomCount>0 || id>0)
                            LogManager.Log($"event=r1_v8_result inputFrameSeq={f.Frame} commandSeq={seq} cmdId={id} I1|K|{f.Origin}|{payload}");
                        _uiDataHandler?.Invoke("combo|"+name+"|"+typed+"|"+(k.Value<string>("hints")??""));
                    }
                } catch(Exception e) {
                    _inputAuthority.EndComboFrame(f,"v8_frame_error");
                    LogManager.Log("event=r1_v8_frame_error reason="+e.Message);
                }
            }
        }

        public void LoadInputModule(string moduleId, string dataJson)
        {
            if (_stopped) return;
            try
            {
                _v8.LoadInputModule(moduleId, dataJson);
            }
            catch (Exception ex)
            {
                LogManager.Log("[Frame] LoadInputModule error: " + ex.Message);
            }
        }

        /// <summary>
        /// 快车道入口：由 XmlSocketServer 前缀检测直接调用，跳过 JObject 构造。
        /// 格式为 F{cam}\x01{hn}[\x02{fps}][\x04{inputPayload}][\x05{bulletVisual}]
        /// [\x06{combatFx}][\x07{rayVisual}][\x08{chainVisual}][\x09{sceneLight}][\x0B{unitMask}]。
        /// </summary>
        public void HandleRaw(string cam, string hn, string fps, string inputPayload,
            string bulletVisualPayload = null, int connectionGeneration = 0,string combatFxPayload=null,
            string rayVisualPayload=null,string chainVisualPayload=null,string sceneLightPayload=null, bool workerAdmissionChecked=false,
            string unitMaskPayload=null)
        {
            Issue205Probe.Current?.Hit(Issue205Counter.ConsumerEnter);
            if (_stopped) { Issue205Probe.Current?.Hit(Issue205Counter.ConsumerStopped); return; }
            if (!workerAdmissionChecked && _workerProjection != null && (_workerProjection.ObserveForbidden("ordinaryBullet", bulletVisualPayload, connectionGeneration)
                || _workerProjection.ObserveForbidden("ray", rayVisualPayload, connectionGeneration)
                || _workerProjection.ObserveForbidden("chain", chainVisualPayload, connectionGeneration)
                || _workerProjection.ObserveCombatDecorations(combatFxPayload, connectionGeneration))) return;
            double sourceReceivedMs;
            long hostFrameOrdinal=_fpsBuffer.ObserveFrameIngress(connectionGeneration,out sourceReceivedMs);
            if(hostFrameOrdinal<0) { Issue205Probe.Current?.Hit(Issue205Counter.ConsumerGenerationRejected); return; }
            try
            {
                HitNumberRuntimeSnapshot hitSnapshot;
                HitNumberCamera weatherCamera;
                lock (_hitNumberLock)
                {
                    hitSnapshot = _hitNumberRuntime.ProcessFrame(
                        cam,
                        hn);
                    weatherCamera = _hitNumberRuntime.Camera;
                }
                _overlay?.UpdateFrame(hitSnapshot);
                VisualFrameStarted?.Invoke();
                try {
                    WeatherCameraObserved?.Invoke(weatherCamera.OffsetX,weatherCamera.OffsetY,weatherCamera.Scale);
                    if(sceneLightPayload!=null && connectionGeneration>=_combatFxGeneration) {
                        if(SceneLightState.TryParse(sceneLightPayload,out var sceneState))SceneLightObserved?.Invoke(sceneState);
                        else LogManager.Log("event=scene_light_state_ignored reason=invalid_frame");
                    }
                    if(combatFxPayload!=null) ObserveCombatFx(combatFxPayload,connectionGeneration,weatherCamera);
                    // Consumed only by this packet's F5 dispatch; never carried to a later frame.
                    lock(_projectileLock) _packetUnitMask=unitMaskPayload;
                    try {
                        ObserveProjectileVisuals(rayVisualPayload,chainVisualPayload,connectionGeneration,weatherCamera);
                        if (bulletVisualPayload != null && _bulletVisualShadow != null)
                            ObserveOrdinaryBulletVisuals(bulletVisualPayload, connectionGeneration, weatherCamera);
                    } finally { lock(_projectileLock) _packetUnitMask=null; }
                } finally { VisualFrameCompleted?.Invoke(); }
                Issue205Probe.Current?.Hit(Issue205Counter.ConsumerVisualDone);

                // Only the identity-checked combo frame can advance V8.
                if (inputPayload?.StartsWith("I1|",StringComparison.Ordinal)==true)
                    HandleVersionedInput(inputPayload,connectionGeneration);

                if (!string.IsNullOrEmpty(fps)) {
                    Issue205Probe.Current?.Hit(Issue205Counter.FpsSection);
                    _decisionEngine?.EvaluateRenderSample(fps.Split('|'),connectionGeneration,
                        hostFrameOrdinal,sourceReceivedMs);
                }
                Issue205Probe.Current?.Hit(Issue205Counter.ConsumerDone);
            }
            catch (Exception ex)
            {
                Issue205Probe.Current?.Hit(Issue205Counter.ConsumerException);
                LogManager.Log("[Frame] HandleRaw error: " + ex.Message);
            }
        }

        private CF7Launcher.ArenaWorker.WorkerProjectionNegotiator _workerProjection;
        internal void SetWorkerProjection(CF7Launcher.ArenaWorker.WorkerProjectionNegotiator projection) => _workerProjection = projection;
        internal bool AcceptWorkerFrame(CF7Launcher.Bus.FrameSections frame, int generation) => _workerProjection == null
            || !(_workerProjection.ObserveForbidden("ordinaryBullet", frame.Bullets, generation)
                || _workerProjection.ObserveForbidden("ray", frame.Rays, generation)
                || _workerProjection.ObserveForbidden("chain", frame.Chains, generation)
                || _workerProjection.ObserveCombatDecorations(frame.Combat, generation));

        /// <summary>
        /// 快车道入口：hn_reset，由前缀 "R" 触发。
        /// </summary>
        public void HandleReset() => HandleReset(0,null);

        internal void HandleReset(int connection, string wire)
        {
            if (_stopped) return;
            try
            {
                if(_inputAuthority!=null)lock(_versionedInputLock) {
                    var t=_inputAuthority.CancelSceneReset(connection,wire);
                    if(t is {} ticket && _inputAuthority.IsWaiting(ticket,InputParticipant.V8))SettleV8(ticket,"scene_reset");
                    else _v8.CancelInput("scene_reset");
                }
                lock (_combatFxLock) WorldShakeCleared?.Invoke();
                HitNumberRuntimeSnapshot snapshot;
                lock (_hitNumberLock) snapshot = _hitNumberRuntime.Reset();
                _overlay?.UpdateFrame(snapshot);
                _bulletVisualShadow?.Reset();
                ResetProjectileScene();
                BulletVisualCleared?.Invoke();
                lock(_combatFxLock) {
                    _minimumCombatFxEpoch=Math.Max(_minimumCombatFxEpoch,(_combatFxEngine?.Epoch??-1)+1);
                    _combatFxEngine?.Reset();CombatFxCleared?.Invoke();
                }
                if (_decisionEngine != null)
                    _decisionEngine.OnSceneReset();
                _fpsBuffer.NotifySceneReset();
            }
            catch (Exception ex)
            {
                LogManager.Log("[Frame] HandleReset error: " + ex.Message);
            }
        }

        /// <summary>
        /// JSON 回退入口：由 MessageRouter 调用（Phase 1 兼容，Phase 3 移除）。
        /// </summary>
        public string Handle(JObject message)
        {
            if (_stopped) return null;
            try
            {
                string cam = message.Value<string>("cam");
                string hn = message.Value<string>("hn");
                HitNumberRuntimeSnapshot snapshot;
                lock (_hitNumberLock)
                    snapshot = _hitNumberRuntime.ProcessFrame(
                        cam,
                        hn);
                _overlay?.UpdateFrame(snapshot);
            }
            catch (Exception ex)
            {
                LogManager.Log("[Frame] Error: " + ex.Message);
            }
            return null; // fire-and-forget
        }
    }
}
