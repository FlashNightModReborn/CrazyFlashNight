using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using CF7Launcher.Guardian.InputOwnership;
using Newtonsoft.Json.Linq;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace CF7Launcher.Guardian.WorldCompositor
{
    internal enum CaptureWaitReason { None, Initial, RenderRefresh, GeometryInvalid, SourceRebuilt, TerminalFault, ScenePresentation, StreamStalled }

    internal sealed partial class WorldCompositorController : IDisposable
    {
        private readonly Form _owner;
        private readonly Control _anchor;
        private readonly Func<IntPtr> _getFlash;
        private readonly Func<bool> _canPresent;
        private readonly Func<double> _clock;
        private readonly CaptureRecoveryTransaction _recovery = new();
        private readonly Func<bool> _shouldPrepare;
        private readonly Action<string> _notify;
        private readonly Action<int> _setRenderHeight;
        private readonly WorldLightingPreset _preset;
        private readonly Dictionary<string,NightVisionProfile> _nightVisionProfiles;
        private NightVisionProfile _appliedNightVision;
        private long _appliedNightVisionScene;
        private double[] _lastNightMatrix;
        private double _lastNightShadowLift = double.NaN;
        private double[] _lastNightPhosphor;
        private string _lutOwner;
        private readonly WorldPresentationCatalog _presentationCatalog;
        private readonly BulletVisualCatalog _bulletCatalog;
        private readonly CombatFxCatalog _combatFxCatalog;
        private readonly WorldShakeCatalog _shakeCatalog;
        private volatile bool _combatFxResourcesReady, _combatFxCapabilityAdvertised, _worldLightsAdvertised;
        private bool _combatFxCapsPublishedOnce;
        private double _lastCombatFxCapAttemptMs;
        internal Func<bool,bool,int,int,int,bool> CombatFxCapabilityChanged;
        internal WorldShakeCatalog ShakeCatalog => _shakeCatalog;
        private int _combatFxCapsGeneration;
        private static readonly WorldShakeGrantSequence ShakeGrants = new();
        private readonly WorldShakeGrantGate _worldShake;
        private readonly Func<bool> _isAppActive;
        private int _lastLoggedShakeGrant = -1;
        private bool _damageLegacyFallback, _shakePanelBlocked, _shakeRenderFaulted, _shakeProfilesReady = true;
        private double _shakeRequiredFrameMs;
        internal event Action PresentationShown;
        internal Action<string> PresentationContextRetired;
        internal Action PerformanceUnavailable;
        internal Action PerformanceRestoredAfterFault;
        private readonly bool _bulletCandidateEnabled;
        private readonly Timer _timer = new Timer { Interval=33 };
        private NativeCompositorSession _native;
        private DevHudLink _devHudLink;
        private double _hudOfferStartedMs;
        private CompositionSceneHost _compositionScene;
        internal WorldRasterPresentation DamagePresentation { get; } = new WorldRasterPresentation();
        internal WorldRasterPresentation ResourcePresentation { get; }
        internal WorldRasterPresentation BottomPresentation { get; }
        internal WorldRasterPresentation BuffPresentation { get; }
        internal WorldRasterPresentation MainHudPresentation { get; }
        private readonly bool _opaqueHudEnabled;
        private bool _playerHudFaulted;
        private IWorldRasterScene _damageRasterScene,_resourceRasterScene,_bottomRasterScene,_buffRasterScene,_mainHudRasterScene;
        private IWorldHudInput _hudInput,_mainHudInput,_combinedHudInput;
        internal void SetHudInput(IWorldHudInput input)
        {
            if(ReferenceEquals(input,_hudInput))return;
            _hudInput=input;RebindHudInput();
        }
        internal void SetMainHudInput(IWorldHudInput input)
        {
            if(ReferenceEquals(input,_mainHudInput))return;
            _mainHudInput=input;RebindHudInput();
        }
        private void RebindHudInput()
        {
            _combinedHudInput=_mainHudInput==null?_hudInput:_hudInput==null?_mainHudInput:new WorldHudInputLayers(_mainHudInput,_hudInput);
            _surface?.SetHudInput(_combinedHudInput);
        }
        internal void RetireLegacyHudGesture() => _surface?.RetireLegacyHudGesture();
        private bool _compositionSceneCommitted;
        private double _streamStalledAt;
        private static bool GpuRoot => CF7Launcher.Config.DevSwfBackend.GpuRoot;
        private WorldPointerSession _surface;
        private WorldOverlayOrder _overlayOrder;
        private readonly IEnumerable<OverlayBase> _overlays;
        private NativePointerBridge _pointerBridge;
        private IntPtr _flash;
        private Rectangle _crop;
        private Point _lastClientOffset;
        private Size _lastFullClientSize;
        private Size _lastCaptureSize;
        private Size _lastAnchorClientSize;
        private double _geometryChangedAtMs=double.NaN;
        private string _lastGeometryRejection;
        private ulong _lastCaptureGeneration,_mappedGeneration,_mappedExtent,_mappingRevision,_layoutRevision;
        private Size _mappedOutput;
        private bool _wakeCommittedSource,_freshItemRequested;
        private ulong _pendingGeneration,_pendingExtent;
        private double _unknownSince;
        private System.Threading.CancellationTokenSource _captureRepaint;
        private volatile CaptureWaitReason _waitReason;
        private WindowManager _sourceWindows;
        private Func<bool> _gameBusinessAdmitted;
        private bool _budgetPresentationPending;
        internal const double RefreshEscalationMs=700;
        internal readonly record struct CaptureView(long Scene, IntPtr Source, long Embed, ulong Generation,
            ulong Extent, Size CaptureSize, Size RootClient, Rectangle Output, int Dpi);
        private CaptureView? _presentedView;
        // The native geometry fixture also consumes this pointer-mapping predicate.
        internal bool CaptureInputBlocked => _waitReason!=CaptureWaitReason.None;
        internal bool KeyboardBlockRequested => _waitReason is not (CaptureWaitReason.None or CaptureWaitReason.RenderRefresh);
        private SessionInputAuthority _r1;
        private long _inputSourceRevision;
        internal bool ProbeWithoutWgc {get; private set;}
        // A harness has no passive keyboard session. Only the isolated arena fixture can
        // request the existing no-capture logic probe here. Never emit a presentation receipt.
        internal void ConfigureArenaLogicProbe(CF7Launcher.AgentHarness.AgentHarnessPolicy policy)
        {
            if (_r1 != null || policy?.AllowsArenaLogicProbe(
                    Environment.GetEnvironmentVariable("CF7_R1_PASSIVE_PROBE_NO_WGC")) != true) return;
            ProbeWithoutWgc = true;
            LogManager.Log("event=arena_logic_probe wgcPresented=false reason=non_input_desktop_probe");
        }
        internal Action PassiveAdmissionChanged;
        internal void ConfigurePassiveInput(SessionInputAuthority input, WindowManager sourceWindows = null,
            Func<bool> gameBusinessAdmitted = null)
        {
            ArgumentNullException.ThrowIfNull(input);
            _r1=input;
            _sourceWindows=sourceWindows;
            _gameBusinessAdmitted=gameBusinessAdmitted;
            ProbeWithoutWgc=Environment.GetEnvironmentVariable("CF7_R1_PASSIVE_PROBE_NO_WGC")=="1";
            if(ProbeWithoutWgc)LogManager.Log("event=r1_capture stimulus=r1_agent_probe wgcPresented=false reason=non_input_desktop_probe");
        }
        internal bool PassiveKeyboardReady => !_disposed && !_faulted && !_inputClosed && !_transitionInputHeld &&
            _pointerBridge?.IsAlive==true && _surface!=null && (ProbeWithoutWgc || !KeyboardBlockRequested);
        internal bool ProbePointerClick(Point point,int button) =>
            PassiveKeyboardReady && (_surface?.PostProbeClick(point,button)??false);
        internal bool ProbePointerDown(Point point,int button) =>
            PassiveKeyboardReady && (_surface?.PostProbeDown(point,button)??false);
        internal bool ProbePointerUp(Point point,int button) =>
            PassiveKeyboardReady && (_surface?.PostProbeUp(point,button)??false);
        internal bool ProbePointerWheel(Point point,int delta) =>
            PassiveKeyboardReady && (_surface?.PostProbeWheel(point,delta)??false);
        internal (bool SameSourceRefresh,bool KeyboardUnchanged,bool OldPointerRejected,bool FreshPointerCommitted) ProbeGeometryChallenge()
        {
            if(!PassiveKeyboardReady || _r1?.IsGameKeyboardAdmitted!=true || _surface==null || _pointerBridge==null)
                return default;
            long kbBefore=_r1.CurrentKeyboardEpoch, geoBefore=_r1.CurrentGeometryVersion;
            long seqBefore=_pointerBridge.EndpointConsumedSeq;
            if(!_surface.TryBeginProbeWorldClaim(new Point(64,64),1,out var oldTicket,out string target))
                return default;
            BeginCaptureWait(CaptureWaitReason.RenderRefresh,false);
            bool refreshKeptKeyboard=!KeyboardBlockRequested && _r1.IsGameKeyboardAdmitted && _r1.CurrentKeyboardEpoch==kbBefore;
            _surface.CancelWorldPointer("geometry_changed");
            EndCaptureWait();
            bool sameRefresh=refreshKeptKeyboard && _r1.CurrentGeometryVersion>geoBefore;
            bool oldRejected=!_r1.ValidatePointerCommit(oldTicket,target);
            bool freshPosted=ProbePointerClick(new Point(64,64),1);
            for(int i=0;freshPosted && i<40 && _pointerBridge.EndpointConsumedSeq<=seqBefore;i++)
                System.Threading.Thread.Sleep(5);
            bool freshCommitted=freshPosted && _pointerBridge.EndpointConsumedSeq>seqBefore;
            bool kbUnchanged=_r1.IsGameKeyboardAdmitted && _r1.CurrentKeyboardEpoch==kbBefore;
            return (sameRefresh,kbUnchanged,oldRejected,freshCommitted);
        }
        internal void SynchronizeInputAdmission()
        {
            if (_waitReason == CaptureWaitReason.RenderRefresh && _gameBusinessAdmitted?.Invoke() == false) {
                ProtectPendingRefresh();
                return;
            }
            _surface?.SynchronizePassiveGrant();
            PassiveAdmissionChanged?.Invoke();
        }
        internal void ObserveNeutralPointerAdmission() => _surface?.ObserveNeutralAdmission();
        private WorldLightingFrame _frame;
        private WorldLightingTransition _lighting = new WorldLightingTransition();
        private long _reportedPendingScene;
        private long _transitionGradeScene, _transitionPresentedScene, _transitionRequestedScene;
        private double _transitionGradeSubmittedAt;
        private sealed class TransitionPaintRequest {
            internal readonly long Scene;
            internal readonly double After;
            internal TransitionPaintRequest(long scene,double after) { Scene=scene; After=after; }
        }
        private TransitionPaintRequest _transitionPaintRequest;
        private void QueueTransitionPaint(long scene,double after) {
            _transitionPaintRequest=new TransitionPaintRequest(scene,after);
        }
        private void RecordTransitionGrade(long scene,double now) {
            _transitionGradeScene=scene; _transitionGradeSubmittedAt=now; _transitionPresentedScene=0;
            if(_transitionRequestedScene==scene)QueueTransitionPaint(scene,now);
        }
        private bool RecordTransitionPaint(TransitionPaintRequest request,double painted) {
            if(!ReferenceEquals(request,_transitionPaintRequest) || _frame?.Ready!=true || _frame.Scene!=request.Scene)
                return false;
            if(!double.IsFinite(painted) || painted<request.After)
                throw new InvalidOperationException("Transition repaint did not satisfy its current frame fence");
            _transitionPaintRequest=null;
            _requiredFrameMs=Math.Max(_requiredFrameMs,painted);
            return true;
        }
        internal void RequireFreshTransitionFrame(long scene) {
            if(_disposed || scene<=0) return;
            InvalidateRecoveryReceipt();
            InvalidatePresentedView();
            _requiredFrameMs=Math.Max(_requiredFrameMs,NowMs());
            _transitionRequestedScene=scene;
            _transitionGradeScene=0; _transitionPresentedScene=0;
            QueueTransitionPaint(scene,_requiredFrameMs);
            LogManager.Log("event=world_transition_frame_required scene="+scene+" frameFenceMs="
                +_requiredFrameMs.ToString("F1",CultureInfo.InvariantCulture));
        }
        internal bool IsTransitionScenePresented(long scene) => !_disposed && !_faulted && _active
            && _surface?.IsPresented == true && _transitionPresentedScene == scene
            && _frame?.Ready == true && _frame.Scene == scene && !_lighting.Pending && !_lighting.WaitingForCapture;
        // A report may now pause/hide an already captured scene. This is only the identity
        // recheck after that capture proof; it never grants an initial world reveal.
        internal bool IsCurrentTransitionScene(long scene) => !_disposed && !_faulted
            && _frame?.Ready == true && _frame.Scene == scene;
        private bool _disposed, _starting, _active;
        private bool _faulted => _recovery.Faulted;
        private double _faultedRevokeDeadlineMs;
        private bool _inputRenewRequested,_inputClosed;
        private volatile bool _transitionInputHeld;
        internal void HoldTransitionInput(bool held) {
            if (_transitionInputHeld==held) return;
            _transitionInputHeld=held;
            lock (_weatherCameraLock) {
                _worldShake.SetModalBlocked(held || _shakePanelBlocked);
                if(held)_native?.ClearMap();
            }
            if(held) {
                ProtectPendingRefresh();
                _surface?.CancelPointer("scene_transition");
            }
            SynchronizeInputAdmission();
        }
        private Task<bool> _retiringInput;
        internal NativePointerBridge InputBridgeForDiagnostics => _pointerBridge;
        internal int InputRenewals { get; private set; }
        private readonly int _inputEpochLimit;
        private bool _permissionChecked, _borderless;
        private double _waitingStateMs;
        private double _requiredFrameMs, _startedMs, _lastLogMs;
        private static int _activeCompositorCount;
        internal static bool IsAnyCompositorActive => System.Threading.Volatile.Read(ref _activeCompositorCount) > 0;
        private bool _countedAsActiveCompositor;
        private sealed class WorldDiagSnapshot
        {
            internal static readonly WorldDiagSnapshot Empty = new WorldDiagSnapshot(
                IntPtr.Zero, false, 0L, false, false, CaptureWaitReason.None.ToString());

            internal readonly IntPtr SurfaceHwnd;
            internal readonly bool RecoveryCover;
            internal readonly long RecoveryCoverShownQpc;
            internal readonly bool RecoveryWaiting;
            internal readonly bool RecoveryDemand;
            internal readonly string RecoveryWaitReason;

            internal WorldDiagSnapshot(
                IntPtr surfaceHwnd,
                bool recoveryCover,
                long recoveryCoverShownQpc,
                bool recoveryWaiting,
                bool recoveryDemand,
                string recoveryWaitReason)
            {
                SurfaceHwnd = surfaceHwnd;
                RecoveryCover = recoveryCover;
                RecoveryCoverShownQpc = recoveryCoverShownQpc;
                RecoveryWaiting = recoveryWaiting;
                RecoveryDemand = recoveryDemand;
                RecoveryWaitReason = recoveryWaitReason;
            }
        }

        private long _lastActiveUiTickQpc;
        private long _lastOnTickQpc;
        private long _recoveryCoverShownQpc;
        private long _surfaceHwndForProbe;
        private volatile WorldDiagSnapshot _worldDiagSnapshot = WorldDiagSnapshot.Empty;
        private IDisposable _freezeProbeWorldRegistration;
        private NativeCompositorSession.CaptureStatus? _lastCaptureStatusSnapshot;
        internal Func<NativeCompositorSession.CaptureStatus?> _readCaptureStatusForTests;
        internal Action<string> _geometryDiagnosticSinkForTests;
        internal Func<long> _probeQpcForTests;
        private readonly bool _profileHudCosts = IsHudCostProfilingRequested;
        private bool _hudCostProfiling;
        private string _hudCostProfileId;

        private void ResetUiTickAnchor() => _lastActiveUiTickQpc = 0;

        private long ReadProbeQpc() => _probeQpcForTests != null ? _probeQpcForTests() : Stopwatch.GetTimestamp();

        private void PublishWorldProbeSnapshot()
        {
            if (_disposed)
            {
                _worldDiagSnapshot = WorldDiagSnapshot.Empty;
                return;
            }
            IntPtr hwnd = new IntPtr(System.Threading.Interlocked.Read(ref _surfaceHwndForProbe));
            bool cover = _recoveryCover;
            long coverShownQpc = cover ? System.Threading.Interlocked.Read(ref _recoveryCoverShownQpc) : 0L;
            bool waiting = _recovery.Waiting;
            bool demand = _recovery.Demand;
            string waitReason = _waitReason.ToString();

            WorldDiagSnapshot prev = _worldDiagSnapshot;
            if (prev.SurfaceHwnd == hwnd
                && prev.RecoveryCover == cover
                && prev.RecoveryCoverShownQpc == coverShownQpc
                && prev.RecoveryWaiting == waiting
                && prev.RecoveryDemand == demand
                && string.Equals(prev.RecoveryWaitReason, waitReason, StringComparison.Ordinal))
            {
                return;
            }
            _worldDiagSnapshot = new WorldDiagSnapshot(hwnd, cover, coverShownQpc, waiting, demand, waitReason);
        }

        private void UpdateActiveCompositorTracking(bool active)
        {
            if (active == _countedAsActiveCompositor) return;
            _countedAsActiveCompositor = active;
            if (!active) DisplayMonitor.Reset(retired: false);
            if (active) System.Threading.Interlocked.Increment(ref _activeCompositorCount);
            else System.Threading.Interlocked.Decrement(ref _activeCompositorCount);
        }

        private CF7Launcher.Diagnostic.WorldProbeState ReadWorldProbeState()
        {
            if (_disposed) return default;
            WorldDiagSnapshot snap = _worldDiagSnapshot;
            long lastTickQpc = System.Threading.Interlocked.Read(ref _lastOnTickQpc);
            long nowQpc = ReadProbeQpc();
            double? recoveryCoverAgeMs = snap.RecoveryCover && snap.RecoveryCoverShownQpc > 0
                ? Math.Max(0.0, (nowQpc - snap.RecoveryCoverShownQpc) * 1000.0 / Stopwatch.Frequency)
                : null;
            double? lastCompositorTickAgeMs = lastTickQpc > 0
                ? Math.Max(0.0, (nowQpc - lastTickQpc) * 1000.0 / Stopwatch.Frequency)
                : null;
            return new CF7Launcher.Diagnostic.WorldProbeState(
                snap.SurfaceHwnd,
                snap.RecoveryCover,
                snap.RecoveryWaiting,
                snap.RecoveryWaitReason,
                recoveryCoverAgeMs,
                lastCompositorTickAgeMs,
                snap.RecoveryDemand);
        }
        private float[] _lastSettings;
        // LUT 路径（lut-set-v1）：_lutActive=原生当前在 LUT 分支；_lastLut/_lastLutLight 是变更检测
        // （变更才上传，不逐帧传）；会话重建（StopCapture/ResetSource）时随 _lastSettings 一并复位。
        private bool _lutActive;
        private byte[] _lastLut;
        private double _lastLutLight;
        private int _appliedWeatherType=-1, _appliedWeatherQuality=-1;
        private float _appliedWeatherIntensity=float.NaN;
        private uint _appliedWeatherSeed;
        private int _appliedWeatherStyleType=-1;
        private int _appliedAtmospherePreset=-1;
        private string _appliedAtmosphereName;
        private float[] _appliedAtmosphereParameters;
        private readonly object _weatherCameraLock=new object();
        private float _weatherCameraX, _weatherCameraY, _weatherCameraScale=1;
        private float _weatherCameraGroundMin=360, _weatherCameraGroundMax=520;
        private bool _weatherCameraDispatchAllowed;
        private float _appliedWeatherCameraX=float.NaN, _appliedWeatherCameraY=float.NaN;
        private float _appliedWeatherCameraScale=float.NaN, _appliedWeatherGroundMin=float.NaN, _appliedWeatherGroundMax=float.NaN;
        private bool _weatherCapabilityAdvertised;
        private double _lastWeatherCapAttemptMs;
        internal Func<bool,bool> WeatherCapabilityChanged;
        internal Func<bool,bool> BulletCapabilityChanged;
        internal Action BulletInvalidated;
        private volatile bool _bulletStylesReady, _bulletCapabilityAdvertised;
        private readonly VisualCapabilityRevocation _bulletRevocation = new();
        private double _lastBulletCapAttemptMs;
        private double _bulletCaptureNotReadyMs;
        private long _lastBulletFrameLogTicks;
        private int _firstProjectileRejectGeneration = int.MinValue;
        private int _targetHeight=1080, _appliedHeight=-1, _effectLevel, _requestedSamples;
        private RenderPresentationRequest _renderCompletion;
        private sealed class RenderPresentationRequest
        {
            internal readonly RenderSelection Selection;
            internal readonly Action<Size> Completed;
            internal double CaptureAfter=double.PositiveInfinity;
            internal RenderPresentationRequest(RenderSelection selection,Action<Size> completed)
            { Selection=selection;Completed=completed; }
        }
        internal Func<Size> ReadFlashSourceSize;
        private float _targetSharpness;
        private float _appliedSharpness=float.NaN;
        private bool _casEnabled=true,_motionFeedbackEnabled;
        private string _imageQuality="MEDIUM";
        private float? _customCas;
        private (bool Cas,bool Feedback,string Quality,int Stage,float? Custom)? _appliedImageOptions;
        internal void ConfigurePostprocessing(bool cas,bool feedback,float? customCas=null) {
            _customCas=customCas;
            _casEnabled=cas;_motionFeedbackEnabled=feedback;
        }
        private void ApplyImageOptions() {
            var options=(Cas:_casEnabled,Feedback:_motionFeedbackEnabled,Quality:_imageQuality,Stage:WorldPostprocessPolicy.CasStage(_imageQuality),Custom:_customCas);
            if(_native==null || _appliedImageOptions==options)return;
            _native.Postprocess(options.Cas,options.Custom ?? WorldPostprocessPolicy.CasStrength(options.Quality),options.Feedback,options.Stage,options.Custom.HasValue);
            _appliedImageOptions=options;
            LogManager.Log("event=world_postprocess_configured cas="+_casEnabled
                +" feedback="+_motionFeedbackEnabled+" quality="+_imageQuality+" casStage="+options.Stage+" customCas="+_customCas);
        }
        private bool _viewportHeld;
        private double _paintFenceMs;
        // A0 观测：「曾经 ready」与「当前推进」分离。_everReady 闩锁首次有效帧；
        // _frameAdvancing 按 250ms 有界窗口判定推进，用于区分停帧/暂停/阻塞，
        // 只观测记录，不触发自动重启或抢焦。
        private bool _everReady, _frameAdvancing, _progressKnown;
        private volatile bool _schedulingAllowed;
        // Loading stalls are not gameplay pressure. Capture must keep running to
        // prove the target scene, without changing quality/viewport behind its report.
        internal bool SchedulingAllowed => _schedulingAllowed && !_transitionInputHeld;
        internal bool RouteCapturedPointer(int x,int y,int message,uint mouseData) =>
            _r1!=null && !_disposed && !_transitionInputHeld && _active && _surface!=null && _surface.RouteCapturedPointer(x,y,message,mouseData);
        internal void ApplyRenderSelection(RenderSelection selection,float sharpness,Action<Size> completed=null)
        {
            if (_disposed) return;
            if(RecoveryHost!=null && _native!=null) {
                _latestRenderSelection=selection;
                _latestRenderCompletion=completed;
                _hasPendingRenderSelection=true;
                _schedulingAllowed=false;
                return;
            }
            SetRenderSelection(selection,completed);
        }

        private void SetRenderSelection(RenderSelection selection,Action<Size> completed)
        {
            RetireDevRaster();
            if (_targetHeight!=selection.Height || _effectLevel!=selection.EffectLevel || _imageQuality!=selection.Quality || _requestedSamples!=selection.RequestedSamples)
                _captureRepaint?.Cancel();
            _targetHeight=selection.Height;
            _effectLevel=selection.EffectLevel;
            _renderCompletion=completed==null ? null : new RenderPresentationRequest(selection,completed);
            _targetSharpness=0; // Production uses CAS; legacy diagnostic setter stays available.
            _imageQuality=selection.Quality;
            _requestedSamples=selection.RequestedSamples;
            _schedulingAllowed=false;
        }
        private bool RecordRenderPaint(RenderPresentationRequest request,double painted)
        {
            if (_disposed || request==null || !ReferenceEquals(request,_renderCompletion)) return false;
            if (!double.IsFinite(painted) || painted<=0) throw new InvalidOperationException("Invalid render repaint fence");
            request.CaptureAfter=painted;
            return true;
        }
        private bool CompleteRenderSelection(RenderPresentationRequest request,double capturedAt,Size source)
        {
            if (_disposed || request==null || !ReferenceEquals(request,_renderCompletion)
                || !double.IsFinite(request.CaptureAfter) || !double.IsFinite(capturedAt)
                || capturedAt<request.CaptureAfter || request.Selection.Height!=_appliedHeight) return false;
            // Clear only this request before invoking external code: the callback may
            // synchronously choose another target, which must retain its own fence.
            _renderCompletion=null;
            request.Completed(source);
            return true;
        }
        // The F packet already drives hit numbers on the socket thread. Forward its
        // camera to the native visual state on that path as well: waiting for the
        // 33 ms UI timer adds a visible frame during running camera movement.
        internal void ObserveWeatherCamera(float x,float y,float scale)
        {
            if (!float.IsFinite(x) || !float.IsFinite(y) || !float.IsFinite(scale)
                || Math.Abs(x)>1000000 || Math.Abs(y)>1000000 || scale<=0 || scale>20) return;
            lock (_weatherCameraLock) {
                _weatherCameraX=x; _weatherCameraY=y; _weatherCameraScale=scale;
                if (_weatherCameraDispatchAllowed && _native!=null) PushWeatherCameraLocked();
            }
        }
        internal void ObserveBulletFrame(BulletVisualFrame frame,float cameraX,float cameraY,float cameraScale)
        {
            if (frame == null) return;
            Exception failure = null;
            lock (_weatherCameraLock)
            {
                if (!_bulletCapabilityAdvertised || !_bulletStylesReady || _native == null) return;
                StageMapLocked(frame,cameraX,cameraY,cameraScale);
                StageUnitMaskLocked(frame);
                try {
                    _native.BulletFrame(frame,cameraX,cameraY,cameraScale);
                    if (frame.NativeOwned && frame.InstanceCount > 0) {
                        long now=Stopwatch.GetTimestamp();
                        if (now-_lastBulletFrameLogTicks>=Stopwatch.Frequency*2) {
                            _lastBulletFrameLogTicks=now;
                            LogManager.Log("event=bullet_visual_native_frame epoch="+frame.Epoch
                                +" frame="+frame.Frame+" normal="+frame.NormalCount
                                +" chain="+frame.ChainCount+" chainEpoch="+frame.ChainEpoch
                                +" chainFrame="+frame.ChainFrame+" overflow="+frame.Overflow);
                        }
                    }
                }
                catch (Exception error) {
                    failure = error;
                    LogManager.Log("event=bullet_visual_native_frame_failed " + error.Message);
                }
            }
            if (failure != null) ProjectileRenderFault("native_frame_failed", failure);
        }
        // Critical projectile-channel malformed/rejected/submission-failed packets
        // share the existing session render-failure path instead of revoking into
        // an AS2 fallback. Capability revocation survives only for real source
        // loss: socket disconnect, capture stop, and owner teardown.
        private void ProjectileRenderFault(string reason, Exception error)
        {
            EnterRenderFault("projectile_" + reason, error ?? new InvalidOperationException(reason));
        }
        internal void RejectBulletFrame(ProjectileFrameRejection rejection)
        {
            TraceProjectileRejection(rejection);
            ProjectileRenderFault("frame_rejected", null);
        }

        internal void TraceProjectileRejection(ProjectileFrameRejection rejection)
        {
            lock (_weatherCameraLock)
            {
                if (rejection.Generation <= _firstProjectileRejectGeneration)
                {
                    PerfTrace.Counter("projectile.frame.reject_repeated");
                    return;
                }
                _firstProjectileRejectGeneration = rejection.Generation;
            }
            var error = rejection.Error;
            LogManager.Log(FormattableString.Invariant(
                $"event=projectile_frame_first_reject channel={rejection.Channel} reason={error.Reason} rejectQpc={rejection.RejectionTimestamp} handlerQpc={Stopwatch.GetTimestamp()} generation={rejection.Generation} epoch={Value(error.Epoch)} seq={Value(error.Sequence)} tick={Value(error.Tick)} group={Value(error.Group)} unit={Value(error.Unit)} step={Value(error.Step)} field={error.Field ?? "null"} row={Value(error.Row)} payloadChars={rejection.PayloadCharacters} sample=\"{rejection.Sample}\""));

            static string Value(int? value) => value?.ToString(CultureInfo.InvariantCulture) ?? "null";
        }
        /// <summary>
        /// AS2 视觉桥主动上报的源端致命故障（容量/配对协议错误）。字段已被
        /// FrameTask.HandleVisualFault 有界校验；消息天然绑定当前连接代。
        /// </summary>
        internal void As2VisualFault(string channel,string reason)
        {
            if (channel == "scene") LogManager.Log("event=scene_light_source_ignored reason="+reason);
            else ProjectileRenderFault("as2_" + channel + "_" + reason,null);
        }
        private void EnterRenderFault(string reason, Exception error)
        {
            // Socket callbacks arrive off the UI thread; the single failure
            // transition (hide, stop capture, dialog, close) stays owner-bound.
            if (_disposed) return;
            lock (_weatherCameraLock)
            {
                _shakeRenderFaulted = true;
                _worldShake.ResetCapture();
            }
            if (_owner.IsDisposed) return;
            if (_owner.InvokeRequired)
            {
                try { _owner.BeginInvoke(new Action(() => EnterRenderFault(reason, error))); }
                catch (Exception invokeError) {
                    LogManager.Log("event=world_compositor_fault_dispatch_failed " + invokeError.Message);
                }
                return;
            }
            if (_owner is GuardianForm { CommittedStartupClose: { } startupClose })
            {
                LogManager.Log($"event=world_compositor_fault_during_startup_close reason={reason} attempt={startupClose.AttemptId} "
                    + $"generation={startupClose.Connection} flashPid={startupClose.FlashPid} flash=0x{startupClose.Target.Window:X} {error}");
                return;
            }
            if (_faulted) return;
            ResetUiTickAnchor();
            _recovery.Fault();
            PublishWorldProbeSnapshot();
            PresentationContextRetired?.Invoke("world_capture_fault");
            SetWaitReason(CaptureWaitReason.TerminalFault);
            PerformanceUnavailable?.Invoke();
            HoldRecoveryPause();
            // Keep bounded ownership-revoke and pause delivery retries alive while the error is visible.
            _faultedRevokeDeadlineMs=NowMs()+10000;
            bool ordinaryErrorView=RecoveryHost?.Visible==true && _anchor.Visible;
            if(ordinaryErrorView)
                RecoveryHost.ShowWorldCaptureError(error.Message, error is GeometryRecoveryTimeout ? RetryGeometryRecovery : null);
            StopCapture();
            if (!_bulletRevocation.Pending && !_rayRevocation.Pending && _capturePause?.AwaitsHoldAck!=true)
            {
                _timer.Stop();
                System.Threading.Interlocked.Exchange(ref _lastOnTickQpc, 0L);
            }
            LogManager.Log("event=world_compositor_failed reason=" + reason + " " + error);
            // Rendering is a runtime requirement. Do not silently continue as a fully lit world.
            if (!ordinaryErrorView && !_owner.IsDisposed) {
                MessageBox.Show(_owner,"世界画面渲染失败，本次游戏将关闭。请保留日志并使用配套构建重试。\n"
                    + error.Message,"画面渲染失败",MessageBoxButtons.OK,MessageBoxIcon.Error);
                _owner.Close();
            }
        }
        internal void BulletConnectionLost()
        {
            RevokeBulletCapability("socket_disconnected");
            _bulletRevocation.Reset();
        }
        internal void ClearBulletFrame()
        {
            lock (_weatherCameraLock)
            {
                try { _native?.ClearBulletFrame(); }
                catch (Exception error) { LogManager.Log("event=bullet_visual_clear_failed " + error.Message); }
            }
        }
        private void RevokeBulletCapability(string reason,bool worldUnavailable=false)
        {
            if(worldUnavailable) RevokeRayCapability(reason);
            bool advertised;
            lock (_weatherCameraLock)
            {
                advertised = _bulletCapabilityAdvertised;
                _bulletCapabilityAdvertised = false;
                try { _native?.ClearBulletFrame(); }
                catch (Exception error) { LogManager.Log("event=bullet_visual_clear_failed " + error.Message); }
            }
            if (!advertised) return;
            BulletInvalidated?.Invoke();
            _bulletRevocation.Request();
            RetryBulletRevocation();
            LogManager.Log("event=bullet_visual_cap_revoke reason=" + reason + " sent=" + !_bulletRevocation.Pending);
        }
        private void RetryBulletRevocation()
        {
            try { _bulletRevocation.TrySend(NowMs(), () => BulletCapabilityChanged?.Invoke(false) == true); }
            catch (Exception error) { LogManager.Log("event=bullet_visual_cap_revoke_retry_failed " + error.Message); }
        }
        internal static bool CanGrantProjectileCapability(bool captureReady, bool sceneReady,
            bool waitingForCapture, long scene, long capturedScene) =>
            captureReady && sceneReady && !waitingForCapture && scene == capturedScene;
        private void NoteBulletCaptureNotReady(string reason)
        {
            NoteRayCaptureNotReady(reason);
            // Temporary capture unavailability suspends presentation only. Live
            // AS2/Host state is retained and resumes on the next ready tick.
            if (!_bulletCapabilityAdvertised) { _bulletCaptureNotReadyMs=0; return; }
            double now=NowMs();
            if (_bulletCaptureNotReadyMs==0) {
                _bulletCaptureNotReadyMs=now;
                LogManager.Log("event=bullet_visual_capture_wait reason=" + reason);
            }
        }

        internal readonly struct LutLabGrabResult
        {
            internal LutLabGrabResult(int code,int width,int height) { Code=code; Width=width; Height=height; }
            internal readonly int Code, Width, Height;
        }
        internal double LightingGamma => _preset.Gamma;
        // dev-only 抓帧桥：返回最近捕获源帧（composite=false，未调色 BGRA）或完整最终合成帧
        // （composite=true，SwapChain Present 前的 BGRA，含光照/夜视/灯光/天气/HUD）。
        // _native 生命周期归 UI 线程，跨线程调用经 owner.Invoke 排队；无有效视口或帧时透传原生码。
        internal LutLabGrabResult GrabLatestFrameBgra(byte[] buffer)
            => GrabFrameBgra(buffer, composite: false);

        internal LutLabGrabResult GrabCompositeFrameBgra(byte[] buffer)
            => GrabFrameBgra(buffer, composite: true);

        private LutLabGrabResult GrabFrameBgra(byte[] buffer, bool composite)
        {
            if (_owner.IsDisposed) return new LutLabGrabResult(NativeCompositorSession.GrabNoFrame,0,0);
            if (_owner.InvokeRequired)
                return (LutLabGrabResult)_owner.Invoke(new Func<LutLabGrabResult>(() => GrabFrameBgra(buffer, composite)));
            var session=_native;
            if (_disposed || session==null) return new LutLabGrabResult(NativeCompositorSession.GrabNoFrame,0,0);
            // 缺陷 X（2026-09-24）：合成器未呈现（含面板遮挡挂起）或世界视口裁剪尚未建立时，
            // 原生侧 crop 为空会退化为整窗回读（含标题栏）。仅世界视口已建立才允许抓帧。
            if (!CanGrabWorldViewport(_active,_crop)) return new LutLabGrabResult(NativeCompositorSession.GrabNoWorldViewport,0,0);
            int width,height;
            int code = composite
                ? session.GrabCompositeFrame(buffer,out width,out height)
                : session.GrabLatestFrame(buffer,out width,out height);
            return new LutLabGrabResult(code,width,height);
        }

        internal JObject SnapshotVisualState()
        {
            if (_owner.IsDisposed) return new JObject { ["active"] = false, ["disposed"] = true };
            if (_owner.InvokeRequired)
                return (JObject)_owner.Invoke(new Func<JObject>(SnapshotVisualState));
            if (_disposed) return new JObject { ["active"] = false, ["disposed"] = true };
            double now = NowMs();
            var night = _appliedNightVision;
            return new JObject
            {
                ["active"] = _active,
                ["canGrab"] = CanGrabWorldViewport(_active, _crop),
                ["cropWidth"] = _crop.Width,
                ["cropHeight"] = _crop.Height,
                ["lightingMode"] = _lighting.CurrentMode ?? "",
                ["lightingLevel"] = _lighting.HasValidState ? (JToken)_lighting.SampleLight(now) : JValue.CreateNull(),
                ["lightingPending"] = _lighting.Pending,
                ["waitingForCapture"] = _lighting.WaitingForCapture,
                ["scene"] = _frame?.Scene ?? 0,
                ["sceneReady"] = _frame?.Ready == true,
                ["nightVisionRequested"] = _lighting.NightVisionRequested,
                ["nightVisionActive"] = night?.Enabled == true,
                ["nightVisionProfile"] = night?.Name ?? "",
                ["nightVisionTitle"] = night?.Title ?? "",
                ["lutActive"] = _lutActive,
                ["lutOwner"] = _lutOwner ?? ""
            };
        }
        internal static bool CanGrabWorldViewport(bool active, System.Drawing.Rectangle crop)
        {
            return active && crop.Width >= 1 && crop.Height >= 1;
        }

        internal static NightVisionProfile ResolveNightVision(Dictionary<string,NightVisionProfile> profiles,string mode,bool requested,bool ready)
            => requested && ready && mode!=null && profiles.TryGetValue(mode,out var profile)?profile:NightVisionProfile.None;
        private static bool SameMatrix(double[] left,double[] right)
        {
            if (right==null || left.Length!=right.Length)return false;
            for(int i=0;i<left.Length;i++)if(Math.Abs(left[i]-right[i])>1e-6)return false;
            return true;
        }

        internal static bool NightLutChanged(double[] matrix,double shadowLift,double[] previousMatrix,double previousLift)
            => !double.IsFinite(previousLift) || Math.Abs(shadowLift-previousLift)>1e-6 || !SameMatrix(matrix,previousMatrix);

        internal WorldCompositorController(
            Form owner, Control anchor, Func<IntPtr> getFlash, Func<bool> active,
            Action<string> toast, string projectRoot, Func<bool> lifecycleAllowed,
            Action<int> setFlashRenderHeight,
            BulletVisualCatalog bulletCatalog = null, CombatFxCatalog combatFxCatalog = null,
            WorldLightSettings lightSettings = null, IEnumerable<OverlayBase> overlays = null,
            bool opaqueHudEnabled = false, Func<bool> isAppActive = null,
            WorldShakeCatalog shakeCatalog = null, Func<double> monotonicMs = null)
        {
            _clock=monotonicMs ?? (() => Stopwatch.GetTimestamp()*1000.0/Stopwatch.Frequency);
            string tempRoot=Path.GetFullPath(Path.Combine(projectRoot,"tmp"))+Path.DirectorySeparatorChar;
            string testCap=Environment.GetEnvironmentVariable("CF7_INPUT_SESSION_TEST_CAP");
            int inputEpochLimit = (int)WorldPointerMapper.EpochLimit;
            if (AppContext.BaseDirectory.StartsWith(tempRoot,StringComparison.OrdinalIgnoreCase) && !string.IsNullOrWhiteSpace(testCap)) {
                if(!int.TryParse(testCap,out inputEpochLimit) || inputEpochLimit<8 || inputEpochLimit>WorldPointerMapper.EpochLimit)
                    throw new ArgumentOutOfRangeException("CF7_INPUT_SESSION_TEST_CAP");
                LogManager.Log("event=world_pointer_test_cap value="+inputEpochLimit+" NOT_DEPLOYED=true");
            }
            _inputEpochLimit=inputEpochLimit;
            _owner=owner; _anchor=anchor; _getFlash=getFlash; _canPresent=active; _notify=toast; _shouldPrepare=lifecycleAllowed;
            _isAppActive=isAppActive;
            Rectangle CurrentOutputBounds() => _anchor.RectangleToScreen(_anchor.ClientRectangle);
            ResourcePresentation = new WorldRasterPresentation(CurrentOutputBounds);
            BottomPresentation = new WorldRasterPresentation(CurrentOutputBounds);
            BuffPresentation = new WorldRasterPresentation(CurrentOutputBounds);
            MainHudPresentation = new WorldRasterPresentation(CurrentOutputBounds);
            bool initialFocused = isAppActive != null
                ? (isAppActive() || IsGameForeground())
                : (owner.IsHandleCreated && GetForegroundWindow() == owner.Handle);
            _worldShake = new WorldShakeGrantGate(ShakeGrants,
                grant => _native?.SetWorldShakeGrant(grant, clearState:true), PublishCombatFxCapsLocked,
                (grant, impulses, x, y, scale) => _native?.SubmitWorldShake(grant, impulses, x, y, scale),
                NowMs, initialFocused,
                Environment.GetEnvironmentVariable("CF7_WORLD_SHAKE_DISABLE") != "1");
            DamagePresentation.Changed += UpdateWorldShakeDamageReady;
            DamagePresentation.Faulted += error => EnterRenderFault("shared_raster", error);
            ResourcePresentation.Faulted += error => RejectPlayerHud("resource_raster", error);
            BottomPresentation.Faulted += error => RejectPlayerHud("bottom_raster", error);
            BuffPresentation.Faulted += error => RejectPlayerHud("buff_raster", error);
            MainHudPresentation.Faulted += error => RejectPlayerHud("main_hud_raster", error);
            _opaqueHudEnabled=opaqueHudEnabled;
            _setRenderHeight=setFlashRenderHeight;
            _bulletCatalog=bulletCatalog;
            _combatFxCatalog=combatFxCatalog;
            _mapRoot=projectRoot;
            _shakeCatalog=shakeCatalog ?? WorldShakeCatalog.Load(projectRoot, LogManager.Log);
            var sceneCatalog=SceneLightCatalog.Load(projectRoot, LogManager.Log);
            _sceneLights=new SceneLightEngine(sceneCatalog, LogManager.Log);
            lightSettings ??= WorldLightSettings.Load(projectRoot, LogManager.Log);
            _worldLights=new WorldLightComposer(lightSettings.MaximumResponse,sceneCatalog.SceneReserve);
            _worldLightSubmissions=new WorldLightSubmitBatch((draw,x,y,scale) => _native?.CombatFxFrame(draw,x,y,scale));
            _overlays=overlays ?? Array.Empty<OverlayBase>();
            _bulletCandidateEnabled=bulletCatalog!=null
                && Environment.GetEnvironmentVariable("CF7_BULLET_NATIVE_DISABLE")!="1";
            _preset=WorldLightingPreset.Load(Path.Combine(projectRoot,"launcher","data","world-lighting","preset.json"),
                message => LogManager.Log(message));
            string visionPath=Path.Combine(projectRoot,"data","environment","color_engine_preset.xml");
            _nightVisionProfiles=File.Exists(visionPath)?NightVisionProfile.Load(visionPath):new Dictionary<string,NightVisionProfile>(StringComparer.Ordinal);
            string visualPath=Path.Combine(projectRoot,
                WorldPresentationCatalog.RelativePath.Replace('/',Path.DirectorySeparatorChar));
            _presentationCatalog=WorldPresentationCatalog.Load(visualPath);
            LogManager.Log("event=world_presentation_catalog sha256="+_presentationCatalog.Sha256+" path="+visualPath);
            _timer.Tick+=OnTick;
            _owner.LocationChanged+=OnGeometryChanged; _owner.SizeChanged+=OnGeometryChanged;
            _owner.VisibleChanged+=OnPresentationVisibilityChanged;
            _owner.DpiChanged+=OnDpiChanged; _owner.FormClosed+=OnClosed;
            _owner.Activated+=OnOwnerActivated; _owner.Deactivate+=OnOwnerDeactivated;
            _anchor.SizeChanged+=OnGeometryChanged; _anchor.LocationChanged+=OnGeometryChanged;
            if(_anchor!=_owner) _anchor.VisibleChanged+=OnPresentationVisibilityChanged;
            _freezeProbeWorldRegistration = CF7Launcher.Diagnostic.UiFreezeProbe.RegisterWorldDiagnostics(ReadWorldProbeState);
            _timer.Start();
        }
        internal void Adopt(WorldLightingFrame frame)
        {
            bool wasPending=_lighting.Pending;
            bool wasWaiting=_lighting.WaitingForCapture;
            long previousScene=_frame?.Scene ?? 0;
            if (_disposed || !_lighting.Adopt(frame,NowMs())) return;
            if (!frame.Ready || frame.Scene!=previousScene) {
                ClearWorldShake();
                _surface?.CancelPointer();
            }
            if(!frame.Ready || frame.Scene!=previousScene) {
                InvalidateRecoveryReceipt();
                InvalidatePresentedView();
            }
            if(previousScene>0 && frame.Scene!=previousScene)
                PresentationContextRetired?.Invoke("world_scene_changed");
            if(frame.Scene!=previousScene)_native?.ResetFeedback();
            _frame=frame;
            lock(_weatherCameraLock)AdoptMapLocked(frame);
            QueueSceneLights(frame);
            if (!frame.Ready || frame.Scene!=previousScene) InvalidateWeather();
            if (_lighting.Pending && (!wasPending || frame.Scene!=previousScene))
                LogManager.Log("event=world_lighting_hold scene="+frame.Scene+" hasGrade="+_lighting.HasValidState);
            if (_lighting.WaitingForCapture && (!wasWaiting || frame.Scene!=previousScene))
                LogManager.Log("event=world_lighting_wait_frame scene="+frame.Scene+" seq="+frame.Sequence);
            if (frame.Ready && !_lighting.WaitingForCapture && (wasPending || frame.Scene!=previousScene || frame.Immediate))
                LogManager.Log("event=world_lighting_state seq="+frame.Sequence+" scene="+frame.Scene+" ready=true light="+frame.Light.ToString("F3",CultureInfo.InvariantCulture)+" mode="+frame.Mode+" sourceNeutral=true blendMs="+_lighting.BlendDurationMs.ToString("F0",CultureInfo.InvariantCulture));
        }
        internal void ResetSource()
        {
            if(_frame!=null || _flash!=IntPtr.Zero)
                PresentationContextRetired?.Invoke("world_source_reset");
            SetWaitReason(CaptureWaitReason.SourceRebuilt);
            _recovery.Begin(NowMs());
            ResetSceneLights();
            _lighting=new WorldLightingTransition(); _reportedPendingScene=0; _frame=null; _schedulingAllowed=false; StopCapture();
            _appliedHeight=-1; _renderCompletion=null;
        }
        private async void OnTick(object sender,EventArgs args)
        {
            CF7Launcher.Diagnostic.UiActivityCounters.IncCompositorTicks();
            if (_disposed) return;
            System.Threading.Interlocked.Exchange(ref _lastOnTickQpc, ReadProbeQpc());
            bool uiTickEligible = _active && _recovery.Demand && !_faulted
                && !_owner.IsDisposed && _owner.Visible && _owner.WindowState != FormWindowState.Minimized;
            if (!uiTickEligible)
            {
                ResetUiTickAnchor();
            }
            else
            {
                long nowQpc = Stopwatch.GetTimestamp();
                long prevQpc = _lastActiveUiTickQpc;
                _lastActiveUiTickQpc = nowQpc;
                if (prevQpc > 0)
                {
                    double tickDeltaMs = (nowQpc - prevQpc) * 1000.0 / Stopwatch.Frequency;
                    CF7Launcher.Diagnostic.FlightRecorderRing.Default.RecordUiTick(
                        tickDeltaMs,
                        scene: (int)(_frame?.Scene ?? 0),
                        flags: _recovery.Waiting ? 2 : 0,
                        eligible: true);
                }
            }
            try {
                SynchronizePresentationDemand();
                // Also runs while repaint/resize awaits. An internal Active or
                // layout gate cannot suspend the continuous demand's budget.
                if(!_faulted && _recovery.Waiting) CheckGeometryRecoveryTimeout(NowMs());
            } catch(Exception error) { EnterRenderFault("presentation_demand",error); return; }
            RetryBulletRevocation();
            RetryRayRevocation();
            lock (_weatherCameraLock) _worldShake.RetryRevocation();
            if (_faulted) {
                if(_capturePause?.AwaitsHoldAck==true) _capturePause.Pump(NowMs());
                if ((!_bulletRevocation.Pending && !_rayRevocation.Pending && _capturePause?.AwaitsHoldAck!=true)
                    || NowMs() >= _faultedRevokeDeadlineMs)
                {
                    _timer.Stop();
                    System.Threading.Interlocked.Exchange(ref _lastOnTickQpc, 0L);
                }
                return;
            }
            // A cross-process repaint can await for the entire recovery budget. The
            // existing UI tick still observes its short keyboard deadline during that await.
            if (_starting) {
                try {
                    if(_waitReason==CaptureWaitReason.RenderRefresh && _native!=null)
                        ObservePendingRefresh(_native.ReadCaptureStatus());
                    SynchronizeInputAdmission();
                } catch(Exception error) { EnterRenderFault("pending_capture",error); }
                return;
            }
            try {
                SynchronizeInputAdmission();
                if(_inputRenewRequested && !_inputClosed) {await RenewInputAsync();if(_disposed || _faulted)return;}
                if(_r1!=null) {
                    // Install the disabled-window pointer bridge as soon as the projector is
                    // embedded, including before the first presentable frame.
                    _starting=true;
                    await EnsurePassiveBridge();
                    _starting=false;
                    if(_disposed || _faulted || _pointerBridge==null)return;
                }
                if(ProbeWithoutWgc) {
                    // No permission request, capture target, render tick or presentation
                    // receipt on the non-input desktop. Keep the real HWND/broker lifetime.
                    return;
                }
                string module=Path.Combine(AppContext.BaseDirectory,NativeCompositorSession.ModuleName);
                bool playerGeometry=CF7Launcher.Config.DevSwfBackend.UsesPlayerGeometry;
                bool visualOnly=CF7Launcher.Config.DevSwfBackend.DirectVisual;
                bool gpuWorld=CF7Launcher.Config.DevSwfBackend.GpuWorld;
                bool internalDrs=CF7Launcher.Config.DevSwfBackend.InternalDrs;
                if (!_permissionChecked) {
                    if (!_shouldPrepare()) return;
                    _starting=true;
                    if (!File.Exists(module)) throw new FileNotFoundException("缺少世界合成模块，请更新完整游戏运行组件",module);
                    if(playerGeometry) {
                        _borderless=false;
                        LogManager.Log("event=world_compositor_borderless status=skipped source="+CF7Launcher.Config.DevSwfBackend.FrameSource);
                    } else {
                        int access=await Task.Run(()=>NativeCompositorSession.RequestBorderless(module));
                        if (_disposed || _faulted) return;
                        _borderless=access==1;
                        LogManager.Log("event=world_compositor_borderless status="+access);
                        if (!_borderless) _notify?.Invoke("当前系统保留画面捕获边框");
                    }
                    _permissionChecked=true;
                }
                if (_native==null) {
                    if(_retiringInput!=null) {
                        var retiring=_retiringInput;
                        _starting=true;bool retired=await retiring;
                        if(ReferenceEquals(_retiringInput,retiring)) _retiringInput=null;
                        if(_disposed || _faulted || _retiringInput!=null)return;
                        if(!retired) {_inputClosed=true;_notify?.Invoke("输入恢复尚未确认，请保留日志后重新启动游戏");return;}
                    }
                    if(_inputClosed)return;
                    if (!_recovery.Demand || _getFlash()==IntPtr.Zero) return;
                    if (_frame?.Ready!=true) {
                        if (_waitingStateMs==0) _waitingStateMs=NowMs();
                        if (NowMs()-_waitingStateMs>30000) throw new TimeoutException("未收到有效的 AS2 场景光照状态");
                        return;
                    }
                    if (visualOnly && DevHudLink.HandoffPending()) {
                        if (_hudOfferStartedMs==0) _hudOfferStartedMs=NowMs();
                        if (NowMs()-_hudOfferStartedMs>2500) throw new TimeoutException("Visual HUD handoff timed out");
                        CheckGeometryRecoveryTimeout(NowMs());
                        return;
                    }
                    _hudOfferStartedMs=0;
                    _waitingStateMs=0; _starting=true;
                    if (_disposed || !SynchronizePresentationDemand()) return;
                    if(_r1==null) {
                        var source=_getFlash();
                        var bridge=await AwaitInputBridge(source,()=>NativePointerBridge.Start(source,_owner.Handle));
                        if(bridge==null) return;
                        if(_disposed || _faulted || source!=_getFlash() || !SynchronizePresentationDemand()) { _retiringInput=bridge.CloseAsync(); return; }
                        _flash=source; _pointerBridge=bridge;
                    }
                    if(_disposed || _faulted || _flash!=_getFlash() || !SynchronizePresentationDemand()) return;
                    if(GpuRoot) {
                        _surface=new WorldPointerSession(_owner,_anchor,_getFlash,_pointerBridge,
                            _inputEpochLimit,(int)WorldPointerMapper.SequenceLimit);
                    } else {
                        _surface=new WorldCompositionSurface(_getFlash,_pointerBridge,_inputEpochLimit,
                            (int)WorldPointerMapper.SequenceLimit) { Owner=_owner }.Input;
                        _overlayOrder=new WorldOverlayOrder(_owner,_surface.Output,_overlays,CanShow);
                    }
                    _surface.SetHudInput(_combinedHudInput);
                    BindInput(_pointerBridge,_surface);
                    if(!GpuRoot)_surface.Output.CreateControl();
                    System.Threading.Interlocked.Exchange(ref _surfaceHwndForProbe, _surface.OutputHandle.ToInt64());
                    PublishWorldProbeSnapshot();
                    _compositionScene=CompositionSceneHost.Create(_surface.OutputHandle,module);
                    _compositionSceneCommitted=false;
                    _recoveryCover=false; _revealedWorld=false;
                    System.Threading.Interlocked.Exchange(ref _recoveryCoverShownQpc, 0L);
                    PublishWorldProbeSnapshot();
                    if(RecoveryHost!=null) {
                        SetRecoveryCover(true,_anchor.RectangleToScreen(_anchor.ClientRectangle));
                        RecoveryHost.ClearWorldCaptureError();
                    }
                    // The native worker, not the WinForms timer, paces visible frames.
                    // Read the launcher's confirmed choice after silent prewarm, before capture.
                    bool interpolateMotion=CF7Launcher.Guardian.DevBackendSwitch.InterpolatesMotion(_mapRoot);
                    IntPtr frameSource=playerGeometry ? _flash : _owner.Handle;
                    uint sourcePid=(uint)Environment.ProcessId;
                    if(playerGeometry && (GetWindowThreadProcessId(frameSource,out sourcePid)==0 || sourcePid==0))
                        throw new InvalidOperationException("开发播放器输入窗口已失效");
                    // Read once. Retirement can race native initialization. A second
                    // null read would select a WGC session for a GPU producer.
                    string boundTexture=playerGeometry ? CF7Launcher.Config.DevSwfBackend.TextureFor(sourcePid) : null;
                    if(playerGeometry && boundTexture==null)
                        throw new InvalidOperationException("缺少共享纹理会话");
                    if (visualOnly) _devHudLink=DevHudLink.Open(sourcePid,boundTexture);
                    IntPtr worldVisual=_compositionScene.AcquireVisual(0);
                    try {
                        _native=new NativeCompositorSession(module,frameSource,sourcePid,_surface.OutputHandle,0,_borderless,
                            worldVisual,interpolateMotion,visualOnly,_devHudLink?.Surface,
                            gpuWorld ? boundTexture : null);
                        if(internalDrs) {
                            _appliedHeight=-1;
                            if (playerGeometry) _native.SetDevRenderHeight(_targetHeight);
                        }
                        _appliedImageOptions=null;ApplyImageOptions();
                    }
                    finally { Marshal.Release(worldVisual); }
                    if (gpuWorld) {
                        LogManager.Log("event=world_compositor_gpu_world route=rgba requested=true");
                    } else if (boundTexture is { } textureId) {
                        bool attached=_native.TryAttachDevSource(textureId);
                        LogManager.Log("event=world_compositor_texture requested=True attached="+attached);
                        if(!attached && visualOnly) throw new InvalidOperationException("无法连接直显会话");
                    }
                    else if (CF7Launcher.Config.DevSwfBackend.CanChoose &&
                        Environment.GetEnvironmentVariable("CF7_DEV_FRAME_PACING") is "baseline" or "arrival") {
                        var pacing=Environment.GetEnvironmentVariable("CF7_DEV_FRAME_PACING");
                        LogManager.Log("event=dev_frame_pacing_setup mode="+pacing+" enabled="+_native.TryEnableDevPacing(pacing));
                    }
                    BeginCaptureWait(_waitReason==CaptureWaitReason.SourceRebuilt
                        ? CaptureWaitReason.SourceRebuilt : CaptureWaitReason.Initial,true);
                    StartHudCostProfile();
                    _damageRasterScene=_opaqueHudEnabled ? new OpaqueHudRasterScene(_native,0) : _compositionScene;
                    _resourceRasterScene=_opaqueHudEnabled && !_playerHudFaulted ? new OpaqueHudRasterScene(_native,1) : null;
                    _bottomRasterScene=_opaqueHudEnabled && !_playerHudFaulted ? new OpaqueHudRasterScene(_native,2) : null;
                    _buffRasterScene=_opaqueHudEnabled && !_playerHudFaulted ? new OpaqueHudRasterScene(_native,3) : null;
                    _mainHudRasterScene=_opaqueHudEnabled && !_playerHudFaulted ? new OpaqueHudRasterScene(_native,4) : null;
                    LogManager.Log("event=world_hud_backend opaque="+_opaqueHudEnabled+" layers=damage,bottom,resources,buffs");
                    _bulletStylesReady=false;
                    _combatFxResourcesReady=false;
                    _shakeProfilesReady=true;
                    if (_native.WorldShakeAvailable) {
                        try {
                            _native.SetWorldShakeProfiles(_shakeCatalog);
                            LogManager.Log("event=world_shake_profiles_applied sha256="+_shakeCatalog.Sha256
                                +" profiles="+_shakeCatalog.Profiles.Length+" maxOffset="+_shakeCatalog.MaxTotalOffsetStagePx);
                        }
                        catch(Exception error) {
                            _shakeProfilesReady=false;
                            LogManager.Log("event=world_shake_profiles_unavailable "+error.Message);
                        }
                    }
                    if (_combatFxCatalog!=null) {
                        if (ShouldEnableNativeCombatFx(out string combatFxSuppressReason)) {
                            try { _native.CombatFxAtlas(_combatFxCatalog);_combatFxResourcesReady=true; }
                            catch(Exception error) { LogManager.Log("event=combat_fx_atlas_unavailable "+error.Message); }
                        } else {
                            LogManager.Log("event=combat_fx_atlas_skipped reason="+(combatFxSuppressReason ?? "direct_visual_suppressed"));
                        }
                    }
                    if (_bulletCandidateEnabled) {
                        try { _native.BulletStyles(_bulletCatalog); _bulletStylesReady=true; }
                        catch (Exception error) {
                            LogManager.Log("event=bullet_visual_styles_unavailable " + error.Message);
                            EnterRenderFault("bullet_styles_unavailable", error);
                            return;
                        }
                    }
                    LogManager.Log("event=world_compositor_identity S=0x"+_owner.Handle.ToString("X")+" P=0x"+_surface.OutputHandle.ToString("X")
                        +" F=0x"+_flash.ToString("X")+" hostPid="+Environment.ProcessId+" inputSession="+_pointerBridge.SessionIdentity);
                    _crop=Rectangle.Empty; _lastClientOffset=Point.Empty; _lastFullClientSize=Size.Empty; _lastCaptureSize=Size.Empty; _lastAnchorClientSize=_anchor.ClientSize; _geometryChangedAtMs=double.NaN; _startedMs=NowMs(); _lastSettings=null; _active=true; UpdateActiveCompositorTracking(true); ResetUiTickAnchor(); _appliedSharpness=float.NaN;
                    _lastLut=null; _lutActive=false; _lutOwner=null; _lastNightMatrix=null; _lastNightShadowLift=double.NaN; _lastNightPhosphor=null; _appliedNightVision=null;
                    ResetUnitSeparation();
                    _appliedWeatherType=-1;
                    _appliedWeatherStyleType=-1;
                    _appliedAtmospherePreset=-1;
                    _appliedAtmosphereName=null;
                    LogManager.Log("event=world_compositor_start flash=0x"+_flash.ToString("X")+" fpsLimit="+(interpolateMotion ? 60 : 30));
                }
                if (_getFlash()!=_flash || !IsWindow(_flash)) { ResetSource(); return; }
                // Scene changes clear native weather before any geometry/ready early return.
                if (_appliedWeatherType<0) ApplyWeather(false);
                if (_appliedAtmospherePreset<0) ApplyAtmosphere(false);
                if(!_pointerBridge.IsAlive && !_inputClosed && !_inputRenewRequested) {
                    _inputClosed=true;_surface.CancelPointer("bridge_closed");
                    LogManager.Log("event=world_pointer_closed_unconfirmed unexpected_exit");
                    _notify?.Invoke("输入连接已停止，请保留日志后重新启动游戏");
                }
                // Scene readiness changes the grade, not ownership of the visible surface.
                // Keep capturing with the held grade until the next scene is ready.
                bool show=_lighting.ShouldPresent(SynchronizePresentationDemand());
                if (show && _lighting.IsOverdue(NowMs()) && _reportedPendingScene!=_frame.Scene) {
                    _reportedPendingScene=_frame.Scene;
                    LogManager.Log("event=world_lighting_hold_long scene="+_frame.Scene);
                }
                SetCaptureActive(show);
                if (!_active) {
                    RefreshHudPresentations();
                    _schedulingAllowed=false;
                    return;
                }
                if(!PrepareRecoveryLayout()) return;
                if(internalDrs) {
                    PumpDevRaster();
                } else if (!_transitionInputHeld && !_inputClosed && !_surface.InputRenewing && _targetHeight!=_appliedHeight && !_surface.IsDragging
                    && (RecoveryHost==null || !CaptureInputBlocked)) {
                    _starting=true; _schedulingAllowed=false;
                    lock (_weatherCameraLock) _worldShake.SetNativeReady(false);
                    double resizeStarted=NowMs();
                    BeginBudgetWait();
                    double heldAt=NowMs();
                    _setRenderHeight(_targetHeight); _appliedHeight=_targetHeight;
                    var resizeRequest=_renderCompletion;
                    bool budgetBeforePaint=resizeRequest!=null && _frame?.Ready==true
                        && !_lighting.WaitingForCapture && _lighting.ReadyScene==_frame.Scene;
                    if(budgetBeforePaint) {
                        ApplyImageOptions();
                        _native.Sharpness(_targetSharpness); _appliedSharpness=_targetSharpness;
                        ApplyWeatherCamera(true); ApplyWeather(true);
                    }
                    double resizedAt=NowMs();
                    if(_waitReason==CaptureWaitReason.RenderRefresh) ObservePendingRefresh(_native.ReadCaptureStatus());
                    if(await PaintCurrentCapture(heldAt) is not {} paint || !TryAcceptRecoveryPaint(paint,out double painted)) return;
                    _paintFenceMs=painted;
                    _requiredFrameMs=Math.Max(_requiredFrameMs,painted);
                    if(budgetBeforePaint) RecordRenderPaint(resizeRequest,painted);
                    LogManager.Log("event=world_render_resize sourceHeight="+_appliedHeight.ToString(CultureInfo.InvariantCulture)
                        +" paintFenceMs="+painted.ToString("F1",CultureInfo.InvariantCulture)
                        +" waitGpuMs="+(heldAt-resizeStarted).ToString("F1",CultureInfo.InvariantCulture)
                        +" resizeMs="+(resizedAt-heldAt).ToString("F1",CultureInfo.InvariantCulture)
                        +" repaintMs="+(NowMs()-resizedAt).ToString("F1",CultureInfo.InvariantCulture)
                        +" handoffMs="+(NowMs()-resizeStarted).ToString("F1",CultureInfo.InvariantCulture));
                    if (!SynchronizePresentationDemand()) return;
                }
                // A covered empty scene can be completely static. Request one real Flash
                // paint for each freshness fence instead of waiting for unrelated animation.
                var transitionPaint=_transitionPaintRequest;
                if(transitionPaint!=null && _frame?.Ready==true && _frame.Scene==transitionPaint.Scene
                    && !_inputClosed && !_surface.InputRenewing) {
                    _starting=true;
                    if(await PaintCurrentCapture(transitionPaint.After) is not {} paint || !TryAcceptRecoveryPaint(paint,out double painted)) return;
                    if(RecordTransitionPaint(transitionPaint,painted))
                        LogManager.Log("event=world_transition_repaint scene="+transitionPaint.Scene+" paintFenceMs="
                            +painted.ToString("F1",CultureInfo.InvariantCulture));
                    // The repaint acknowledgment is not a WGC capture receipt. Read a later
                    // frame before granting scene presentation or changing the curtain.
                    return;
                }
                HoldRecoveryPause();
                _capturePause?.Pump(NowMs());
                NativeCompositorSession.Stats stats;
                using (CF7Launcher.Diagnostic.InputLatencyProbe.Measure("world_read")) stats=_native.Read();
                if (stats.State==2 || stats.State==3) throw new InvalidOperationException(stats.Message+" HRESULT=0x"+stats.Error.ToString("X8"));
                var capture=_native.ReadCaptureStatus();
                if(GpuRoot && _everReady && _active && _surface.IsPresented) {
                    double now=NowMs();
                    if(_streamStalledAt==0 && !CaptureInputBlocked && !_recovery.Waiting && !_transitionInputHeld
                        && !_inputClosed && _devRaster==null && _frame?.Ready==true && capture.PresentedFrameQpcMs>0
                        && now-capture.PresentedFrameQpcMs>=2000) {
                        // A retained world or independently refreshed HUD cannot
                        // authorize input while the VM / stream is unresponsive.
                        _streamStalledAt=now;
                        _requiredFrameMs=Math.Max(_requiredFrameMs,now);
                        _wakeCommittedSource=false;
                        BeginCaptureWait(CaptureWaitReason.StreamStalled,false);
                        LogManager.Log($"event=gpu_root_stall state=held scene={_frame.Scene} ageMs={now-capture.PresentedFrameQpcMs:F1}");
                        _notify?.Invoke("主片暂时没有新画面，等待恢复");
                    }
                    if(_streamStalledAt>0) {
                        CheckGeometryRecoveryTimeout(now);
                        if(_inputClosed || !_pointerBridge.IsAlive)throw new GeometryRecoveryTimeout();
                        if(capture.PresentedFrameQpcMs<_streamStalledAt) {
                            HoldRecoveryPause();
                            _capturePause?.Pump(now);
                            EmitCompositorDiagnostics(stats,false,false);
                            return;
                        }
                        // Serialize the repaint behind the receiver's confirmed
                        // cancel on this pinned session. No gameplay work is replayed.
                        _starting=true;
                        if(await PaintCurrentCapture(_streamStalledAt) is not {} resumed ||
                            !TryAcceptRecoveryPaint(resumed,out double painted))return;
                        _requiredFrameMs=Math.Max(_requiredFrameMs,painted);
                        LogManager.Log($"event=gpu_root_stall state=repaint pts={_pointerBridge.RootPaintPts} elapsedMs={NowMs()-_streamStalledAt:F1}");
                        _streamStalledAt=0;
                        return; // normal capture, layout, PTS and pause gates own release
                    }
                }
                ObservePendingRefresh(capture);
                if (!Synchronize(capture)) {
                    BeginCaptureWait(PendingPresentationReason(geometryUnverified:true),true);
                    lock (_weatherCameraLock) _worldShake.SetNativeReady(false);
                    NoteBulletCaptureNotReady("geometry_unknown");
                    CheckGeometryRecoveryTimeout(NowMs());
                    return;
                } // native errors are still checked before geometry admission
                bool ready=capture.HasPresentation(_mappedGeneration,_mappedExtent,_mappingRevision,_requiredFrameMs,_surface.OutputSize);
                if(internalDrs && ready) {
                    // Only the initial attachment needs a new first-frame input fence.
                    // Later changes keep presenting the prior image at identical geometry.
                    ObserveDevRaster(capture);
                    ready=_appliedHeight>0 && (!GpuRoot || (_devRaster==null &&
                        _native.RootPresented(_mappingRevision,_pointerBridge.RootPaintPts)));
                }
                // This is a per-extent DComp submission fence. The same geometry
                // and input gates still decide when the world can be revealed.
                if (ready && _devHudLink != null)
                    ready=_devHudLink.Reveal(_surface.OutputSize);
                // Deadline wins before cover/input/capability changes, for every
                // host type. A matching late receipt cannot revive a fault.
                double receiptAt=NowMs();
                if(_recovery.Waiting) CheckGeometryRecoveryTimeout(receiptAt);
                if(ready) {
                    _freshItemRequested=false; _wakeCommittedSource=false;
                    if(BudgetFenceSatisfied(capture)) {
                        double waited=_recovery.Elapsed(receiptAt);
                        bool wasWaiting=_recovery.Waiting;
                        long transaction=_recovery.Revision;
                        if(!_recovery.TryComplete(transaction,receiptAt)) return;
                        PublishWorldProbeSnapshot();
                        if(wasWaiting)
                            LogManager.Log("event=world_compositor_geometry_recovered generation="+capture.Generation
                                +" extentRevision="+capture.ExtentRevision+" mapping="+_mappingRevision+" present="+capture.PresentSerial
                                +" frameQpcMs="+capture.PresentedFrameQpcMs+" output="+_surface.OutputSize
                                +" transaction="+transaction+" waitMs="+waited.ToString("F1",CultureInfo.InvariantCulture));
                        if(_recoveryCover) SetRecoveryCover(false,_surface.OutputBounds);
                        if(_retryingGeometry) {
                            _retryingGeometry=false;
                            lock (_weatherCameraLock) _shakeRenderFaulted=false;
                            PerformanceRestoredAfterFault?.Invoke();
                            LogManager.Log("event=world_compositor_retry_verified");
                        }
                    }
                } else {
                    BeginCaptureWait(PendingPresentationReason(),false);
                    CheckGeometryRecoveryTimeout(NowMs());
                    if(_wakeCommittedSource && capture.AcceptedMapping==_mappingRevision) {
                        // The held worker may have released the only static repaint. Wake once;
                        // the acknowledgement must never advance this mapping's frozen fence.
                        _wakeCommittedSource=false; _starting=true;
                        await PaintCurrentCapture(NowMs());
                        return;
                    }
                }
                if (ready) _bulletCaptureNotReadyMs=0;
                else {
                    lock (_weatherCameraLock) _worldShake.SetNativeReady(false);
                    NoteBulletCaptureNotReady("capture_not_ready");
                }
                // A0 观测：推进证据用有界窗口而非逐 tick 比较——30FPS 下逐 tick 比
                // LastFrameQpcMs 会因两时钟错位交替 flap。age<250ms 视为推进中；
                // 静态/暂停场景源不推进是合法的，不按固定帧龄判死，只分离事实：
                // everReady（曾经出帧）、advancing（推进窗口内）、sceneReady（AS2 场景状态）。
                bool advancing=stats.LastFrameQpcMs>0 && NowMs()-stats.LastFrameQpcMs<250;
                if (ready) _everReady=true;
                if (!_progressKnown || advancing!=_frameAdvancing)
                {
                    _progressKnown=true; _frameAdvancing=advancing;
                    LogManager.Log("event=world_compositor_progress state="+(advancing?"advancing":"stalled")
                        +" everReady="+_everReady+" sceneReady="+(_frame?.Ready==true)
                        +" captureQpcMs="+stats.LastFrameQpcMs.ToString("F1",CultureInfo.InvariantCulture));
                }
                // Observe healthy FPS during a gesture; only the actual resize waits
                // for release. Frequent clicks must not reset the recovery timer.
                _schedulingAllowed=!_inputClosed && !_surface.InputRenewing && ready && _frame?.Ready==true && _targetHeight==_appliedHeight && _renderCompletion==null && !_hasPendingRenderSelection;
                if (ready)ApplyImageOptions();
                if (ready && _appliedSharpness!=_targetSharpness) { _native.Sharpness(_targetSharpness); _appliedSharpness=_targetSharpness; }
                // Read() reports a captured frame after its Present submission. This is a
                // timestamp freshness fence, not proof of the pixels' semantic scene identity.
                if (ready && _lighting.ConfirmCapturedFrame(capture.PresentedFrameQpcMs,NowMs()))
                    LogManager.Log("event=world_lighting_frame_handoff scene="+_lighting.ReadyScene+" captureQpcMs="+capture.PresentedFrameQpcMs.ToString("F1",CultureInfo.InvariantCulture));
                if(ready) {
                    if(CaptureInputBlocked && BudgetFenceSatisfied(capture)) {
                        // A proven native receipt ends its deadline. An intentionally loading
                        // scene can still withhold input without ageing into a geometry fault.
                        if(_frame?.Ready==true && !_lighting.Pending && !_lighting.WaitingForCapture && _lighting.ReadyScene==_frame.Scene)
                            EndCaptureWait();
                    }
                    _surface.FlushMove();
                }
                lock(_weatherCameraLock) {
                    if(ApplySceneLightsLocked() && _native!=null)
                        _worldLightSubmissions.Submit(_worldLights.Compose(_weatherCameraX,_weatherCameraY,_weatherCameraScale),_weatherCameraX,_weatherCameraY,_weatherCameraScale,false);
                }
                ApplyWorldCamera();
                // Read can still report the pre-paint capture while Synchronize
                // releases our held viewport. Keep the submitted target during
                // that wait; clearing weather here would invalidate the fence.
                // Scene readiness inside both setters continues to gate ownership.
                bool waitingForBudgetCapture=_renderCompletion!=null && double.IsFinite(_renderCompletion.CaptureAfter);
                ApplyWeatherCamera(ready || waitingForBudgetCapture);
                ApplyWeather(ready || waitingForBudgetCapture);
                if (!internalDrs && ready && _frame?.Ready==true && !_lighting.WaitingForCapture && _lighting.ReadyScene==_frame.Scene
                    && !_transitionInputHeld && !_inputClosed && !_surface.InputRenewing
                    && !_surface.IsDragging && _targetHeight==_appliedHeight && _renderCompletion!=null) {
                    var request=_renderCompletion;
                    if (!double.IsFinite(request.CaptureAfter)) {
                        // Height may be unchanged while quality/effects change. A
                        // native-only Present can reuse the old Flash texture, so
                        // every complete target needs its own post-setter repaint.
                        _starting=true;
                        BeginBudgetWait();
                        if(await PaintCurrentCapture(NowMs()) is not {} paint || !TryAcceptRecoveryPaint(paint,out double painted)) return;
                        _paintFenceMs=painted;
                        _requiredFrameMs=Math.Max(_requiredFrameMs,painted);
                        // An ApplyRenderSelection/ResetSource during the await may
                        // supersede the target. Its callback cannot inherit this paint.
                        RecordRenderPaint(request,painted);
                        return;
                    }
                    CompleteRenderSelection(request,capture.PresentedFrameQpcMs,
                        ReadFlashSourceSize?.Invoke() ?? _crop.Size);
                }
                ApplyAtmosphere(ready);
                // The grade is submitted after Read's Present. Require a subsequent fresh
                // capture before granting U12 reveal; this is still not a physical pixel receipt.
                if (ready && !_lighting.Pending && !_lighting.WaitingForCapture) {
                    if (_transitionGradeScene != _lighting.ReadyScene) {
                        RecordTransitionGrade(_lighting.ReadyScene,NowMs());
                    } else if (capture.PresentedFrameQpcMs >= _transitionGradeSubmittedAt)
                        _transitionPresentedScene = _transitionGradeScene;
                } else _transitionPresentedScene = 0;
                bool projectileReady = CanGrantProjectileCapability(ready, _frame?.Ready == true,
                    _lighting.WaitingForCapture, _frame?.Scene ?? 0, _lighting.ReadyScene);
                PublishRayCapability(projectileReady);
                // The directly rendered Flash window remains visible while DWM accepts the
                // new tree. Showing the black surface before this first commit causes a flash.
                if (!_compositionSceneCommitted && ready && stats.Presented > 0) {
                    _compositionScene.Commit();
                    _compositionSceneCommitted = true;
                    PerfTrace.Mark("world.first_scene_committed");
                }
                if (ready && _compositionSceneCommitted && (!_surface.IsPresented || !_revealedWorld)) {
                    if(!_surface.IsPresented) _surface.PresentOutput();
                    _revealedWorld=true;
                    PlaceBelowHud();
                    PresentationShown?.Invoke();
                    if (_r1 != null) _surface.RefreshPointer();
                }
                if(ready && _surface.IsPresented && _frame?.Ready==true && _transitionPresentedScene==_frame.Scene
                    && IsTransitionScenePresented(_frame.Scene))
                    _presentedView=CurrentView(capture);
                if(ready) DrainRenderSelection();
                RefreshHudPresentations();
                if (ready && !_weatherCapabilityAdvertised && NowMs()-_lastWeatherCapAttemptMs>=500) {
                    _lastWeatherCapAttemptMs=NowMs();
                    try { _weatherCapabilityAdvertised=WeatherCapabilityChanged?.Invoke(true)==true; }
                    catch (Exception error) { LogManager.Log("event=world_weather_cap_failed "+error.Message); }
                }
                if (projectileReady && !_bulletRevocation.Pending && _bulletStylesReady && _native.BulletResourcesReady && !_bulletCapabilityAdvertised
                    && NowMs()-_lastBulletCapAttemptMs>=500 && BulletCapabilityChanged!=null) {
                    _lastBulletCapAttemptMs=NowMs();
                    lock (_weatherCameraLock) _bulletCapabilityAdvertised=true;
                    bool sent=false;
                    try { sent=BulletCapabilityChanged(true); }
                    catch (Exception error) { LogManager.Log("event=bullet_visual_cap_failed " + error.Message); }
                    if (!sent) RevokeBulletCapability("cap_send_failed");
                    else LogManager.Log("event=bullet_visual_cap_native");
                }
                UpdateCombatFxCapabilities(ready, projectileReady, capture.PresentedFrameQpcMs);
                if (NowMs()-_lastLogMs>1000) {
                    _lastLogMs=NowMs();
                    LogHudCosts(stats);
                    LogUnitMaskDiagnostics();
                    LogDirectFx();
                    var bulletSync=_native.ReadBulletSync();
                    if(bulletSync.SubmittedVersion!=0) {
                        double bulletAge=bulletSync.PresentedVersion==0 ? -1
                            : bulletSync.PresentedQpcMs-bulletSync.PresentedSubmittedQpcMs;
                        LogManager.Log("event=world_bullet_sync candidateOrdinary="+bulletSync.SubmittedOrdinaryEpoch+":"+bulletSync.SubmittedOrdinaryFrame
                            +"->"+bulletSync.PresentedOrdinaryEpoch+":"+bulletSync.PresentedOrdinaryFrame
                            +" candidateChain="+bulletSync.SubmittedChainEpoch+":"+bulletSync.SubmittedChainFrame
                            +"->"+bulletSync.PresentedChainEpoch+":"+bulletSync.PresentedChainFrame
                            +" candidateVersions="+bulletSync.SubmittedVersion+"->"+bulletSync.PresentedVersion
                            +" coalesced="+bulletSync.CoalescedVersions+" ageMs="+bulletAge.ToString("F3",CultureInfo.InvariantCulture)
                            +" captureQpcMs="+bulletSync.PresentedCaptureQpcMs.ToString("F3",CultureInfo.InvariantCulture)
                            +" candidateFresh="+((bulletSync.PresentedFlags&1)!=0?1:0)
                            +" candidateFrameIds=true sourceLogicalFrameInStats=false presentedSourceMatchKnown=false");
                        if(CF7Launcher.Diagnostic.FocusTrace.Enabled)CF7Launcher.Diagnostic.FocusTrace.Record("world.bullet_sync",new {
                            submittedOrdinaryEpoch=bulletSync.SubmittedOrdinaryEpoch,submittedOrdinaryFrame=bulletSync.SubmittedOrdinaryFrame,
                            submittedChainEpoch=bulletSync.SubmittedChainEpoch,submittedChainFrame=bulletSync.SubmittedChainFrame,
                            presentedOrdinaryEpoch=bulletSync.PresentedOrdinaryEpoch,presentedOrdinaryFrame=bulletSync.PresentedOrdinaryFrame,
                            presentedChainEpoch=bulletSync.PresentedChainEpoch,presentedChainFrame=bulletSync.PresentedChainFrame,
                            submittedVersion=bulletSync.SubmittedVersion,presentedVersion=bulletSync.PresentedVersion,
                            coalescedVersions=bulletSync.CoalescedVersions,presentedCount=bulletSync.PresentedCount,
                            presentedSnapshotAgeMs=bulletAge,captureQpcMs=bulletSync.PresentedCaptureQpcMs,
                            candidateFresh=(bulletSync.PresentedFlags&1)!=0,candidateFrameIds=true,
                            sourceLogicalFrameInStats=false,presentedSourceMatchKnown=false,physicalScanoutVerified=false });
                        var sourceTag=CF7Launcher.Diagnostic.FocusTrace.Enabled?_native.ReadBulletSource():null;
                        if(sourceTag is {} tag) {
                            string status=NativeCompositorSession.BulletSourceStatus(tag.Status);
                            LogManager.Log("event=world_bullet_source status="+status+" sample="+tag.SampleNumber
                                +" source="+tag.SourceEpoch+":"+tag.SourceFrame+" tagValid="+tag.TagValid
                                +" history="+tag.HistoryCount+" matchedOrdinary="+tag.MatchedOrdinaryEpoch+":"+tag.MatchedOrdinaryFrame
                                +" matchedChain="+tag.MatchedChainEpoch+":"+tag.MatchedChainFrame+" items="+tag.MatchedItems
                                +" sourceSize="+tag.SourceWidth+"x"+tag.SourceHeight
                                +" captureQpcMs="+tag.CaptureQpcMs.ToString("F3",CultureInfo.InvariantCulture)
                                +" sampleQpcMs="+tag.SampleQpcMs.ToString("F3",CultureInfo.InvariantCulture)
                                +" scope=sampled_gpu_tag_and_history physicalScanoutVerified=false");
                            if(CF7Launcher.Diagnostic.FocusTrace.Enabled)CF7Launcher.Diagnostic.FocusTrace.Record("world.bullet_source",new {
                                status,tag.SampleNumber,tag.SourceEpoch,tag.SourceFrame,tag.TagValid,tag.HistoryCount,
                                tag.MatchedOrdinaryEpoch,tag.MatchedOrdinaryFrame,tag.MatchedChainEpoch,tag.MatchedChainFrame,
                                tag.MatchedItems,tag.SourceWidth,tag.SourceHeight,tag.CaptureQpcMs,tag.SampleQpcMs,
                                scope="sampled_gpu_tag_and_history",physicalScanoutVerified=false });
                        }
                    }
                    EmitCompositorDiagnostics(stats, ready, advancing);
                }
            } catch (Exception error) {
                EnterRenderFault("tick", error);
            } finally { _starting=false; }
        }
        private void StartHudCostProfile()
        {
            _hudCostProfiling=false;_hudCostProfileId=null;
            if(!_profileHudCosts)return;
            try {
                if(_native?.HudCostSamplingAvailable!=true)return;
                _native.SetHudCostSampling(true);
                _hudCostProfileId="hwc:"+Guid.NewGuid().ToString("N");_hudCostProfiling=true;
            } catch(Exception error) {LogManager.Log("[WorldHudCost] sampling unavailable: "+error.Message);}
        }
        private void LogHudCosts(NativeCompositorSession.Stats stats)
        {
            if(!_hudCostProfiling)return;
            try {
                LogManager.Log("[WorldHudCost] "+Newtonsoft.Json.JsonConvert.SerializeObject(new {
                    id=_hudCostProfileId,source="native",scene=_frame?.Scene,
                    received=stats.Received,presented=stats.Presented,
                    raster=_native.ReadHudRaster(),work=_native.ReadWork(),cost=_native.ReadHudCost(),
                    scope="Cumulative diagnostic CPU copy spans and asynchronous GPU world/HUD intervals; excludes WGC, Present, DWM and physical scanout"
                }));
            } catch(Exception error) {
                _hudCostProfiling=false;
                try {_native?.SetHudCostSampling(false);} catch { }
                LogManager.Log("[WorldHudCost] sampling stopped: "+error.Message);
            }
        }
        [DllImport("user32.dll")] private static extern IntPtr GetAncestor(IntPtr hwnd,uint flags);
        private async Task EnsurePassiveBridge()
        {
            IntPtr source=_getFlash();
            if(_flash!=IntPtr.Zero && _flash!=source) {
                PresentationContextRetired?.Invoke("world_source_replaced");
                _recovery.Begin(NowMs());
                StopCapture();
            }
            if(_retiringInput!=null) {
                var retiring=_retiringInput;
                bool retired=await retiring;
                if(ReferenceEquals(_retiringInput,retiring)) _retiringInput=null;
                if(_disposed || _faulted || _retiringInput!=null)return;
                if(!retired)_inputClosed=true;
            }
            if(_disposed || _faulted || _inputClosed || _pointerBridge!=null || _sourceWindows==null || source==IntPtr.Zero || source!=_getFlash() ||
                GetAncestor(source,2)!=(GpuRoot ? source : _owner.Handle))return;
            long revision=_inputSourceRevision,embed=_sourceWindows.EmbedEpoch;
            var bridge=await AwaitInputBridge(source,()=>NativePointerBridge.Start(source,_owner.Handle,_r1.Mode));
            if(bridge==null) return;
            if(_disposed || _faulted || revision!=_inputSourceRevision || embed!=_sourceWindows.EmbedEpoch || source!=_getFlash()){_retiringInput=bridge.CloseAsync();return;}
            _flash=source;_pointerBridge=bridge;
            if(ProbeWithoutWgc) {
                _waitReason=CaptureWaitReason.None;
                PublishWorldProbeSnapshot();
                var surface=new WorldCompositionSurface(_getFlash,bridge,_inputEpochLimit,(int)WorldPointerMapper.SequenceLimit);
                BindInput(bridge,surface.Input);
                LogManager.Log("event=r1_probe_bridge_ready stimulus=r1_agent_probe wgcPresented=false reason=non_input_desktop_probe");
            }
        }
        // Input installation belongs to the source, not to a scene/layout repaint.
        // Both successful and failed broker starts must retire with that source.
        internal async Task<NativePointerBridge> AwaitInputBridge(IntPtr source,
            Func<Task<NativePointerBridge>> start,Func<bool> additionalCurrent=null)
        {
            long revision=_inputSourceRevision,embed=_sourceWindows?.EmbedEpoch ?? 0;
            bool current() => !_disposed && !_faulted && revision==_inputSourceRevision
                && embed==(_sourceWindows?.EmbedEpoch ?? 0) && source==_getFlash()
                && (additionalCurrent?.Invoke() ?? true);
            try {
                var bridge=await start();
                if(current()) return bridge;
                if(bridge!=null) _retiringInput=bridge.CloseAsync();
                return null;
            } catch when(!current()) { return null; }
        }

        internal void BindInput(NativePointerBridge bridge,WorldPointerSession surface)
        {
            _pointerBridge=bridge;_surface=surface;_flash=_getFlash();
            if(_r1!=null) {
                _surface.BindPassiveInput(_r1,_sourceWindows.PassiveSessionForeground,_sourceWindows.HandleUserReturnWindowMessage);
                _r1.AttachNative(bridge.BeginSemanticCancel);
            }
            _surface.SetCaptureInputBlocked(CaptureInputBlocked);
            _surface.RenewalRequested+=()=>_inputRenewRequested=true;
        }
        private async Task RenewInputAsync()
        {
            if(_inputRenewRequested && !_inputClosed) {
                    _starting=true;_inputRenewRequested=false;
                    var old=_pointerBridge;var surface=_surface;var source=_flash;
                    bool closed=await old.CloseAsync(surface.GracefulRenewal);
                    if(_disposed || _faulted || surface!=_surface || source!=_getFlash())return;
                    if(!closed) {
                        _inputClosed=true;_notify?.Invoke("输入恢复尚未确认，请保留日志后重新启动游戏");
                    } else {
                        try {
                            var next=await AwaitInputBridge(source,
                                ()=>NativePointerBridge.Start(source,_owner.Handle,PassiveFlashInputMode.Disabled),()=>surface==_surface);
                            if(next==null) return;
                            if(_disposed || _faulted || surface!=_surface || source!=_getFlash()) {_retiringInput=next.CloseAsync();return;}
                            _pointerBridge=next;surface.Rebind(next);if(_r1!=null)_r1.AttachNative(next.BeginSemanticCancel);InputRenewals++;
                            LogManager.Log("event=world_pointer_renewed session="+next.SessionIdentity+" count="+InputRenewals);
                        } catch(Exception error) {
                            _inputClosed=true;LogManager.Log("event=world_pointer_closed_unconfirmed bind="+error.Message);
                            _notify?.Invoke("输入恢复尚未确认，请保留日志后重新启动游戏");
                        }
                    }
                }
        }
        // Also used before resuming a covered world after a panel equipment change.
        private void ApplyWorldCamera()
        {
            double cameraNow=NowMs();
            var night=ResolveNightVision(_nightVisionProfiles,_lighting.CurrentMode,_lighting.NightVisionRequested,
                _frame?.Ready==true && !_lighting.Pending && !_lighting.WaitingForCapture && _lighting.ReadyScene==_frame.Scene);
            long visionScene=_frame?.Scene??0;
            var matrix=_lighting.Sample(cameraNow);
            var settings=_preset.ShaderSettings(matrix);
            byte[] upload=null;
            bool useLut=night.Enabled || _preset.UsesLut(_lighting.CurrentMode);
            string owner=night.Enabled?"night":useLut?"ambient":null;
            double lutLight=useLut && !night.Enabled?WorldLutSet.ClampLight(_lighting.SampleLight(cameraNow)):0;
            double shadowLift=night.Enabled && _lighting.SampleLight(cameraNow)!=7?night.ShadowLift:0;
            double[] phosphor=night.Enabled && _lighting.SampleLight(cameraNow)!=7?night.Phosphor:null;
            if(night.Enabled) {
                // Profiles with equal matrices may still differ in their phosphor ramp.
                if(_lutOwner!=owner || !ReferenceEquals(night,_appliedNightVision) || !ReferenceEquals(phosphor,_lastNightPhosphor)
                        || NightLutChanged(matrix,shadowLift,_lastNightMatrix,_lastNightShadowLift))
                    upload=WorldLutBaker.BakeMatrix(matrix,_preset.Gamma,shadowLift,phosphor);
            } else if(useLut) {
                if(_lutOwner!=owner || _lastLut==null || Math.Abs(lutLight-_lastLutLight)>1e-6)
                    upload=_preset.LutSet.BlendLevel(lutLight);
            }
            bool profileChanged=!ReferenceEquals(night,_appliedNightVision) || _appliedNightVisionScene!=visionScene;
            bool cameraChanged=profileChanged || upload!=null || useLut!=_lutActive || _lastSettings==null;
            for(int i=0;!cameraChanged && i<settings.Length;i++)
                if(Math.Abs(settings[i]-_lastSettings[i])>1e-6f)cameraChanged=true;
            if(cameraChanged) {
                _native.NightVision(night,visionScene,settings,useLut,upload);
                _appliedNightVision=night;_appliedNightVisionScene=visionScene;_lastSettings=settings;
                _lutOwner=owner;_lutActive=useLut;
                if(night.Enabled){_lastNightMatrix=matrix;_lastNightShadowLift=shadowLift;_lastNightPhosphor=phosphor;}
                else if(useLut){if(upload!=null)_lastLut=upload;_lastLutLight=lutLight;}
                if(profileChanged)LogManager.Log("event=night_vision_profile mode="+night.Name+" title="+night.Title+" active="+night.Enabled+" scene="+visionScene);
                if(profileChanged)ApplyNightVisionUnits(night,visionScene);
            }
        }

        private bool CanShow() => !_owner.IsDisposed && _owner.Visible && _owner.WindowState!=FormWindowState.Minimized && _anchor.Visible && _canPresent();
        private bool Synchronize(NativeCompositorSession.CaptureStatus status)
        {
            using var latency = CF7Launcher.Diagnostic.InputLatencyProbe.Measure("world_geometry");
            Control viewport=GpuRoot ? _owner : _anchor;
            Rectangle screen=viewport.RectangleToScreen(viewport.ClientRectangle);
            if(GpuRoot) {
                if(status.AcceptedMapping==0 || !TryResolveTextureGeometry(screen,screen,
                    new Size(status.Width,status.Height),out var rootGeometry))return false;
                _pendingGeneration=0;
                if(CommitGeometrySnapshot(rootGeometry,NowMs(),observation:status)) {
                    _surface.RefreshPointer();
                    LogManager.Log($"event=gpu_root_mapping revision={_mappingRevision} extent={_mappedExtent} output={screen.Size}");
                }
                return !_viewportHeld;
            }
            if (!GetClientRect(_flash,out Rect client)) return UnknownWindowGeometry();
            var sourceOrigin=new Point(0,0);
            if (!ClientToScreen(_flash,ref sourceOrigin)) return UnknownWindowGeometry();
            var source=new Rectangle(sourceOrigin,new Size(client.Right,client.Bottom));
            if (CF7Launcher.Config.DevSwfBackend.UsesPlayerGeometry) {
                if (_lastCaptureGeneration!=status.Generation) {
                    _lastCaptureGeneration=status.Generation;
                    LogManager.Log("event=world_compositor_capture_generation value="+_lastCaptureGeneration+" source="+CF7Launcher.Config.DevSwfBackend.FrameSource);
                }
                if ((_devHudLink!=null && source!=screen) ||
                    !TryResolveTextureGeometry(screen,source,new Size(status.Width,status.Height),out var geometry)) {
                    BeginCaptureWait(CaptureWaitReason.GeometryInvalid,true);
                    return RejectGeometry("texture_client_pending",screen,source,Rectangle.Empty);
                }
                return ApplyGeometry(status,geometry,Rectangle.Empty,Rectangle.Empty,true);
            }
            if (DwmGetWindowAttribute(_owner.Handle,9,out Rect frame,Marshal.SizeOf<Rect>())!=0) throw new InvalidOperationException("Cannot resolve capture bounds");
            if(!GetWindowRect(_owner.Handle,out Rect window))return UnknownWindowGeometry();
            if(_lastCaptureGeneration!=status.Generation) {
                _lastCaptureGeneration=status.Generation;
                LogManager.Log("event=world_compositor_capture_generation value="+_lastCaptureGeneration+" WGC="+new Size(status.Width,status.Height)+" window="+window.Rectangle);
            }
            return SynchronizeGeometry(status,screen,source,frame.Rectangle,window.Rectangle);
        }
        // Texture blit restores the full player client (including letterbox).
        // Output and input sizes can differ under dynamic resolution. The native
        // extent must agree, and the usual post-fence Present still gates input.
        internal static bool TryResolveTextureGeometry(Rectangle screen,Rectangle source,Size observedClient,out WorldGeometrySnapshot geometry)
        {
            geometry=default;
            if(screen.Width<1 || screen.Height<1 || source.Width<1 || source.Height<1 || source.Size!=observedClient)
                return false;
            geometry=new WorldGeometrySnapshot(screen,source,source,new Rectangle(Point.Empty,source.Size),Point.Empty);
            return true;
        }
        internal bool SynchronizeGeometry(NativeCompositorSession.CaptureStatus status,Rectangle screen,Rectangle source,
            Rectangle extendedFrame,Rectangle windowFrame)
        {
            Size content=new Size(status.Width,status.Height);
            // S is captured and P is independently presented. Cross-DPI child
            // rounding can put F one pixel beyond P while still inside S. P is
            // not the capture boundary: refusing here left an old crop active
            // throughout restore/maximize until a later DRS resize happened.
            // DWM and the Flash child can round their bottom edges one pixel
            // apart after a window move. Capture only the measured intersection;
            // keep rejecting larger misses instead of inventing an origin.
            if (!TryResolveGeometrySnapshot(screen,source,extendedFrame,windowFrame,content,out WorldGeometrySnapshot geometry,out string rejectionReason)) {
                BeginCaptureWait(CaptureWaitReason.GeometryInvalid,true);
                if(status.Width>0 && rejectionReason.StartsWith("capture_bounds_pending",StringComparison.Ordinal)) {
                    double now=NowMs();
                    if(_pendingGeneration!=status.Generation || _pendingExtent!=status.ExtentRevision) {
                        _pendingGeneration=status.Generation;_pendingExtent=status.ExtentRevision;_unknownSince=now;
                    }
                    if(!_freshItemRequested && now-_unknownSince>=400 && _native.RefreshCaptureItem(status)) {
                        _freshItemRequested=true;
                        LogManager.Log("event=world_compositor_capture_item_refresh generation="+status.Generation
                            +" extentRevision="+status.ExtentRevision+" actual="+content+" item="+status.ItemWidth+"x"+status.ItemHeight
                            +" pool="+status.PoolWidth+"x"+status.PoolHeight+" frameQpcMs="+status.FrameQpcMs);
                    }
                }
                return RejectGeometry(rejectionReason,screen,source,extendedFrame);
            }
            return ApplyGeometry(status,geometry,extendedFrame,windowFrame,false);
        }
        private bool ApplyGeometry(NativeCompositorSession.CaptureStatus status,WorldGeometrySnapshot geometry,
            Rectangle extendedFrame,Rectangle windowFrame,bool textureOnly)
        {
            Rectangle screen=geometry.OutputScreen,source=geometry.SourceScreen;
            _pendingGeneration=0;
            bool boundsChanged=_surface.OutputBounds!=screen;
            bool committed=CommitGeometrySnapshot(geometry,NowMs(),observation:status);
            if(_viewportHeld)return RejectGeometry("capture_changed_before_commit",screen,source,geometry.CaptureFrame);
            _lastGeometryRejection=null;
            if (committed || boundsChanged) {
                if (boundsChanged) _surface.OutputBounds=screen;
                if (_r1 != null) _surface.RefreshPointer();
                string origin=textureOnly ? " source="+CF7Launcher.Config.DevSwfBackend.FrameSource : " dwmFrame="+extendedFrame+" windowFrame="+windowFrame+" WGC="+new Size(status.Width,status.Height);
                LogManager.Log("event=world_compositor_geometry FClient="+source+" captureFrame="+geometry.CaptureFrame+origin+" crop="+geometry.Crop+" clientOffset="+geometry.ClientOffset+" generation="+status.Generation+" extentRevision="+status.ExtentRevision+" mapping="+_mappingRevision+" P="+_surface.OutputBounds+" frameFenceMs="+_requiredFrameMs.ToString("F1",CultureInfo.InvariantCulture));
            }
            return true;
        }
        private void InvalidateWeather()
        {
            _appliedWeatherType=-1;
            _appliedWeatherStyleType=-1;
            _appliedAtmospherePreset=-1;
            _appliedAtmosphereName=null;
            lock (_weatherCameraLock) {
                _weatherCameraDispatchAllowed=false;
                _appliedWeatherCameraX=_appliedWeatherCameraY=_appliedWeatherCameraScale=float.NaN;
            }
        }
        private void ApplyAtmosphere(bool captureReady)
        {
            if (_native==null) return;
            WorldLightingFrame frame=_frame;
            bool show=captureReady && frame?.Ready==true && frame.Atmosphere.Name!="none"
                && _lighting.ReadyScene==frame.Scene && !_lighting.WaitingForCapture;
            string name=show ? frame.Atmosphere.Name : "none";
            int preset=name=="none" ? 0 : name=="custom" ? 11 : _presentationCatalog.Atmosphere(name).Family;
            float[] parameters=show ? frame.Atmosphere.NativeParameters : AtmosphereFrame.None.NativeParameters;
            if (show && preset!=11 && name!=_appliedAtmosphereName) {
                AtmosphereLook look=_presentationCatalog.Atmosphere(name);
                _native.AtmosphereStyle(look.Family,look.Tuning);
            }
            bool changed=preset!=_appliedAtmospherePreset || _appliedAtmosphereParameters==null;
            for (int i=0;!changed && i<parameters.Length;i++)
                changed=parameters[i]!=_appliedAtmosphereParameters[i];
            if (changed) _native.Atmosphere(preset,parameters);
            _appliedAtmospherePreset=preset;
            _appliedAtmosphereParameters=parameters;
            if (!changed && name==_appliedAtmosphereName) return;
            _appliedAtmosphereName=name;
            LogManager.Log("event=world_atmosphere_apply scene="+(frame?.Scene ?? 0)+" preset="+preset
                +" captureReady="+captureReady);
        }
        private void ApplyWeather(bool captureReady)
        {
            if (_native==null) return;
            WorldLightingFrame frame=_frame;
            bool show=captureReady && frame!=null && frame.Ready && frame.WeatherNative
                && _lighting.ReadyScene==frame.Scene && !_lighting.WaitingForCapture;
            int type=show ? frame.WeatherType : 0;
            float intensity=show ? frame.WeatherIntensity : 0;
            // The same Host target owns both Flash and the native weather budget.
            int quality=show ? NativeVisualBudget.FromEffectLevel(_effectLevel).WeatherQuality : 3;
            uint seed=show ? unchecked((uint)frame.Scene) : 0;
            if (show && type!=0 && type!=_appliedWeatherStyleType) {
                WeatherLook look=_presentationCatalog.Weather(type);
                _native.WeatherStyle(look.Type,look.Count,look.Tuning);
                _appliedWeatherStyleType=type;
            }
            if (type==_appliedWeatherType && intensity==_appliedWeatherIntensity
                && quality==_appliedWeatherQuality && seed==_appliedWeatherSeed) return;
            _native.Weather(type,intensity,quality,seed);
            _appliedWeatherType=type; _appliedWeatherIntensity=intensity;
            _appliedWeatherQuality=quality; _appliedWeatherSeed=seed;
            LogManager.Log("event=world_weather_apply scene="+(frame?.Scene ?? 0)+" type="+type
                +" intensity="+intensity.ToString("F2",CultureInfo.InvariantCulture)
                +" quality="+quality+" captureReady="+captureReady
                +" waitingForCapture="+_lighting.WaitingForCapture);
        }
        private void ApplyWeatherCamera(bool captureReady)
        {
            WorldLightingFrame frame=_frame;
            bool allow=_native!=null && captureReady && frame?.Ready==true
                && (frame.WeatherNative || frame.Atmosphere.Name!="none")
                && _lighting.ReadyScene==frame.Scene && !_lighting.WaitingForCapture;
            lock (_weatherCameraLock) {
                _weatherCameraDispatchAllowed=allow;
                if (!allow) return;
                _weatherCameraGroundMin=frame.WeatherGroundMin;
                _weatherCameraGroundMax=frame.WeatherGroundMax;
                PushWeatherCameraLocked();
            }
        }
        // Caller holds _weatherCameraLock. StopCapture takes the same lock before
        // freeing the native session, so the socket callback cannot use a dead handle.
        private void PushWeatherCameraLocked()
        {
            if (_weatherCameraX==_appliedWeatherCameraX && _weatherCameraY==_appliedWeatherCameraY
                && _weatherCameraScale==_appliedWeatherCameraScale
                && _weatherCameraGroundMin==_appliedWeatherGroundMin
                && _weatherCameraGroundMax==_appliedWeatherGroundMax) return;
            _native.WeatherCamera(_weatherCameraX,_weatherCameraY,_weatherCameraScale,
                _weatherCameraGroundMin,_weatherCameraGroundMax);
            _appliedWeatherCameraX=_weatherCameraX; _appliedWeatherCameraY=_weatherCameraY;
            _appliedWeatherCameraScale=_weatherCameraScale;
            _appliedWeatherGroundMin=_weatherCameraGroundMin;
            _appliedWeatherGroundMax=_weatherCameraGroundMax;
        }
        private Task<RecoveryPaintReceipt?> PaintCurrentCapture(double after)
        {
            var native=_native; var bridge=_pointerBridge; var source=_flash; ulong layout=_layoutRevision;
            long scene=_frame?.Scene ?? 0, embed=_sourceWindows?.EmbedEpoch ?? 0;
            int connection=_capturePause?.CurrentConnection ?? 0;
            ulong generation=native.CaptureGeneration;
            bool sourceCurrent() => _native==native && _pointerBridge==bridge
                && _getFlash()==source && _layoutRevision==layout && (_frame?.Scene ?? 0)==scene
                && (_sourceWindows?.EmbedEpoch ?? 0)==embed && (_capturePause?.CurrentConnection ?? 0)==connection
                && native.CaptureGeneration==generation;
            return AwaitRecoveryPaint(after,bridge.RepaintAsync,sourceCurrent);
        }

        internal readonly record struct RecoveryPaintReceipt(double Timestamp,long Transaction,Func<bool> SourceCurrent);

        // The native bridge and deterministic tests share this await/retirement path.
        // The receipt is checked again by its consumer after the outer await;
        // completing a Task is not authority to commit a fence or release a lease.
        internal async Task<RecoveryPaintReceipt?> AwaitRecoveryPaint(double after,
            Func<double,double,System.Threading.CancellationToken,Task<double>> repaint,Func<bool> sourceCurrent)
        {
            if(!SynchronizePresentationDemand()) return null;
            if(!_recovery.Waiting) BeginCaptureWait(PendingPresentationReason(),false);
            long transaction=_recovery.Revision;
            bool current() => !_disposed && _recovery.IsCurrent(transaction) && sourceCurrent();
            using var target = new System.Threading.CancellationTokenSource();
            _captureRepaint = target;
            try {
                double painted=await repaint(after,CaptureDeadline(),target.Token);
                // Demand can change without a render tick while the UI awaits.
                SynchronizePresentationDemand();
                if(!current() || target.IsCancellationRequested) {
                    LogManager.Log("event=world_compositor_repaint_rejected transaction="+transaction+" current="+_recovery.Revision);
                    return null;
                }
                CheckGeometryRecoveryTimeout(NowMs());
                if(!double.IsFinite(painted) || painted<after)
                    throw new InvalidOperationException("Repaint did not satisfy the current frame fence");
                return new RecoveryPaintReceipt(painted,transaction,sourceCurrent);
            } catch(Exception) {
                SynchronizePresentationDemand();
                if(target.IsCancellationRequested || !current()) return null;
                if(_recovery.Expired(NowMs())) throw new GeometryRecoveryTimeout();
                throw;
            }
            finally { if (ReferenceEquals(_captureRepaint,target)) _captureRepaint=null; }
        }

        internal bool TryAcceptRecoveryPaint(RecoveryPaintReceipt receipt,out double painted)
        {
            painted=0;
            if(_disposed || !SynchronizePresentationDemand() || !_recovery.IsCurrent(receipt.Transaction)
                || !receipt.SourceCurrent()) return false;
            CheckGeometryRecoveryTimeout(NowMs());
            painted=receipt.Timestamp;
            return true;
        }
        private double CaptureDeadline() => _recovery.Deadline;
        private CaptureView CurrentView(NativeCompositorSession.CaptureStatus status) =>
            new(_frame?.Scene ?? 0,_getFlash(),_sourceWindows?.EmbedEpoch ?? 0,status.Generation,status.ExtentRevision,
                new Size(status.Width,status.Height),_owner.ClientSize,_anchor.RectangleToScreen(_anchor.ClientRectangle),_owner.DeviceDpi);
        private bool LayoutMatches(CaptureView view) => view.RootClient==_owner.ClientSize && view.Dpi==_owner.DeviceDpi
            && view.Output==_anchor.RectangleToScreen(_anchor.ClientRectangle);
        private bool RefreshAdmitted => _renderCompletion!=null && _frame?.Ready==true && !_lighting.Pending
            && !_lighting.WaitingForCapture && _lighting.ReadyScene==_frame.Scene && _active && _surface?.IsPresented==true
            && !_transitionInputHeld && !_shakePanelBlocked && !_inputClosed && _flash==_getFlash()
            && (_gameBusinessAdmitted?.Invoke() ?? false);

        internal static CaptureWaitReason ClassifyRefresh(CaptureView? last, CaptureView current, bool admitted)
        {
            if(last is not {} previous || previous.Scene!=current.Scene || current.Scene<=0) return CaptureWaitReason.Initial;
            if(current.Source==IntPtr.Zero || previous.Source!=current.Source || previous.Embed!=current.Embed
                || current.Generation==0 || previous.Generation!=current.Generation) return CaptureWaitReason.SourceRebuilt;
            return admitted && previous==current && current.Extent!=0 ? CaptureWaitReason.RenderRefresh : CaptureWaitReason.GeometryInvalid;
        }
        private void BeginBudgetWait() => BeginBudgetWait(CurrentView(_native.ReadCaptureStatus()),RefreshAdmitted);
        internal void BeginBudgetWait(CaptureView view,bool admitted)
        {
            _budgetPresentationPending=_renderCompletion!=null;
            var reason=ClassifyRefresh(_presentedView,view,admitted && _budgetPresentationPending);
            BeginCaptureWait(reason,true);
        }
        private bool BudgetFenceSatisfied(NativeCompositorSession.CaptureStatus status) =>
            !_budgetPresentationPending || _renderCompletion==null || (_renderCompletion.Selection.Height==_appliedHeight
            && double.IsFinite(_renderCompletion.CaptureAfter) && status.PresentedFrameQpcMs>=_renderCompletion.CaptureAfter);
        private CaptureWaitReason PendingPresentationReason(bool geometryUnverified=false)
        {
            if(_waitReason is not (CaptureWaitReason.None or CaptureWaitReason.ScenePresentation)) return _waitReason;
            return !geometryUnverified && _transitionInputHeld && _transitionRequestedScene>0
                && _frame?.Scene==_transitionRequestedScene ? CaptureWaitReason.ScenePresentation : CaptureWaitReason.GeometryInvalid;
        }
        private void ObservePendingRefresh(NativeCompositorSession.CaptureStatus status)
        {
            _lastCaptureStatusSnapshot = status;
            if(_waitReason!=CaptureWaitReason.RenderRefresh) return;
            var identity=ClassifyRefresh(_presentedView,CurrentView(status),RefreshAdmitted);
            bool owesFrame=_viewportHeld || !BudgetFenceSatisfied(status)
                || !status.HasPresentation(_mappedGeneration,_mappedExtent,_mappingRevision,_requiredFrameMs,_surface.OutputSize);
            ObserveRefreshDeadline(identity,owesFrame,NowMs());
        }
        internal void ObserveRefreshDeadline(CaptureWaitReason identity,bool owesFrame,double now)
        {
            if(_waitReason!=CaptureWaitReason.RenderRefresh) return;
            if(identity!=CaptureWaitReason.RenderRefresh) SetWaitReason(identity);
            else if(owesFrame && _recovery.Waiting && _recovery.Elapsed(now)>=RefreshEscalationMs) ProtectPendingRefresh();
        }
        private void InvalidatePresentedView()
        {
            RetireDevRaster();
            _presentedView=null;
            ProtectPendingRefresh();
        }
        private void ProtectPendingRefresh()
        {
            if(_waitReason==CaptureWaitReason.RenderRefresh) SetWaitReason(CaptureWaitReason.GeometryInvalid);
        }
        private bool UnknownWindowGeometry()
        {
            BeginCaptureWait(CaptureWaitReason.GeometryInvalid,true);
            return false;
        }
        private void SetWaitReason(CaptureWaitReason reason)
        {
            bool pointerWasBlocked=CaptureInputBlocked;
            _waitReason=reason;
            PublishWorldProbeSnapshot();
            if(pointerWasBlocked!=CaptureInputBlocked) _surface?.SetCaptureInputBlocked(CaptureInputBlocked);
            SynchronizeInputAdmission();
        }
        internal void BeginCaptureWait(CaptureWaitReason reason,bool hold)
        {
            if(_recovery.Begin(NowMs(),reason==CaptureWaitReason.StreamStalled && GpuRoot))
                LogManager.Log("event=world_compositor_recovery_begin transaction="+_recovery.Revision
                    +" reason="+reason+" budgetMs="+_recovery.BudgetMs);
            _schedulingAllowed=false;
            // An ordinary budget request cannot downgrade an outstanding strict wait.
            if(_waitReason is CaptureWaitReason.None or CaptureWaitReason.RenderRefresh ||
                (_waitReason==CaptureWaitReason.ScenePresentation && reason!=CaptureWaitReason.RenderRefresh) ||
                reason is CaptureWaitReason.SourceRebuilt or CaptureWaitReason.TerminalFault)
                SetWaitReason(reason);
            PublishWorldProbeSnapshot();
            if(hold && !_viewportHeld && _native!=null) {
                if(!GpuRoot)_native.HoldViewport();
                _viewportHeld=true;
            }
            HoldRecoveryPause();
        }
        internal void EndCaptureWait()
        {
            if(!_recovery.TryComplete(_recovery.Revision,NowMs())) return;
            _budgetPresentationPending=false;
            _capturePause?.ReleaseOwned(NowMs());
            SetWaitReason(CaptureWaitReason.None);
        }
        private void CheckGeometryRecoveryTimeout(double now)
        {
            if (!_recovery.Demand) return;
            if (_recovery.Begin(now)) PublishWorldProbeSnapshot();
            double waited = _recovery.Elapsed(now);

            // 1. Authoritative deadline check FIRST — NEVER call _native?.ReadCaptureStatus() on the
            //    expired path (a blocked native mutex cannot be interrupted by try/catch and would
            //    prevent GeometryRecoveryTimeout from reaching GuardianForm's "重试画面" Retry button!).
            if (_recovery.Expired(now))
            {
                LogGeometryPendingFromManagedCache(waited, isFinalTimeout: true);
                if (CF7Launcher.Config.DevSwfBackend.Enabled && _native == null && _inputClosed)
                    throw new InvalidOperationException("开发播放器输入通道未能安全关闭，请退出后重新启动开发候选。");
                throw new GeometryRecoveryTimeout();
            }

            // 2. Non-expired throttled diagnostic log: isolate ReadCaptureStatus() so a transient
            //    native status error never aborts active recovery or suppresses Retry.
            if (now - _lastLogMs > 1000)
            {
                _lastLogMs = now;
                LogGeometryPendingWithNativeProbe(waited);
            }
        }

        private static string FormatCaptureStatusReceipt(NativeCompositorSession.CaptureStatus? sample, double requiredFrameMs)
        {
            if (sample is not { } s) return "";
            return " generation=" + s.Generation + " extentRevision=" + s.ExtentRevision
                + " actual=" + s.Width + "x" + s.Height + " item=" + s.ItemWidth + "x" + s.ItemHeight
                + " pool=" + s.PoolWidth + "x" + s.PoolHeight
                + " observed=" + s.ObservedFrames + " accepted=" + s.AcceptedMapping
                + " presented=" + s.PresentedGeneration + "/" + s.PresentedExtentRevision + "/" + s.PresentedMapping
                + " serial=" + s.PresentSerial + " fenceMs=" + requiredFrameMs
                + " sourceMs=" + s.PresentedFrameQpcMs + " output=" + s.OutputWidth + "x" + s.OutputHeight;
        }

        private void LogGeometryPendingFromManagedCache(double waited, bool isFinalTimeout)
        {
            try
            {
                string receipt = FormatCaptureStatusReceipt(_lastCaptureStatusSnapshot, _requiredFrameMs);
                if (CF7Launcher.Config.DevSwfBackend.Enabled && _native == null)
                    receipt += " native=absent passiveBridge=" + (_pointerBridge != null) + " inputClosed=" + _inputClosed
                        + " retiring=" + (_retiringInput != null) + " starting=" + _starting + " permissionChecked=" + _permissionChecked;

                string line = "event=world_compositor_geometry_pending waitMs="
                    + waited.ToString("F1", CultureInfo.InvariantCulture) + " viewportHeld=" + _viewportHeld
                    + " transaction=" + _recovery.Revision
                    + " waitReason=" + _waitReason + " pointerBlocked=" + CaptureInputBlocked
                    + " keyboardBlockRequested=" + KeyboardBlockRequested
                    + " cached=true" + (isFinalTimeout ? " finalTimeout=true" : "")
                    + " " + (_lastGeometryRejection ?? "reason=presentation_pending") + receipt;

                _geometryDiagnosticSinkForTests?.Invoke(line);

                long nowQpc = Stopwatch.GetTimestamp();
                int tid = Environment.CurrentManagedThreadId;
                string capturedDetail = line.Length > 512 ? line.Substring(0, 512) : line;
                LogManager.EnqueuePerfEvent(
                    "mark",
                    1,
                    nowQpc,
                    tid,
                    () => new JObject
                    {
                        ["name"] = isFinalTimeout ? "world.geometry_recovery_timeout" : "world.geometry_recovery_pending_cached",
                        ["detail"] = capturedDetail
                    },
                    highPriority: isFinalTimeout);
            }
            catch
            {
                // Zero-throwing: diagnostic logging on timeout must never suppress GeometryRecoveryTimeout.
            }
        }

        private void LogGeometryPendingWithNativeProbe(double waited)
        {
            NativeCompositorSession.CaptureStatus? sample = null;
            string probeError = null;
            try
            {
                sample = _readCaptureStatusForTests != null
                    ? _readCaptureStatusForTests()
                    : _native?.ReadCaptureStatus();
                if (sample.HasValue)
                    _lastCaptureStatusSnapshot = sample;
            }
            catch (Exception ex)
            {
                probeError = ex.GetType().Name;
                sample = _lastCaptureStatusSnapshot;
            }

            string receipt = FormatCaptureStatusReceipt(sample, _requiredFrameMs);
            if (probeError != null)
                receipt += " captureStatusError=" + probeError;
            if (CF7Launcher.Config.DevSwfBackend.Enabled && _native == null)
                receipt += " native=absent passiveBridge=" + (_pointerBridge != null) + " inputClosed=" + _inputClosed
                    + " retiring=" + (_retiringInput != null) + " starting=" + _starting + " permissionChecked=" + _permissionChecked;

            string line = "event=world_compositor_geometry_pending waitMs="
                + waited.ToString("F1", CultureInfo.InvariantCulture) + " viewportHeld=" + _viewportHeld
                + " transaction=" + _recovery.Revision
                + " waitReason=" + _waitReason + " pointerBlocked=" + CaptureInputBlocked + " keyboardBlockRequested=" + KeyboardBlockRequested
                + " " + (_lastGeometryRejection ?? "reason=presentation_pending") + receipt;

            try
            {
                _geometryDiagnosticSinkForTests?.Invoke(line);
                LogManager.Log(line);
            }
            catch
            {
                // Isolate diagnostic log failures from active recovery.
            }
        }
        internal sealed class GeometryRecoveryTimeout() : TimeoutException("世界捕获几何没有恢复有效范围") { }

        private bool RejectGeometry(string reason,Rectangle output,Rectangle source,Rectangle capture)
        {
            _schedulingAllowed=false;
            string detail="reason="+reason+" FClient="+source+" captureFrame="+capture+" P="+output+" retainedCrop="+_crop;
            if(detail!=_lastGeometryRejection) {
                _lastGeometryRejection=detail;
                LogManager.Log("event=world_compositor_geometry_wait "+detail);
            }
            return false;
        }
        internal static Rectangle CalculateCrop(Rectangle game,Rectangle capturedFrame)
        {
            if (!TryCalculateCrop(game,capturedFrame,out Rectangle crop)) throw new ArgumentException("Game viewport outside capture bounds");
            return crop;
        }
        internal static bool TryCalculateCrop(Rectangle game,Rectangle capturedFrame,out Rectangle crop)
            => TryCalculateCrop(game,capturedFrame,out crop,out _);
        internal static bool TryCalculateCrop(Rectangle game,Rectangle capturedFrame,out Rectangle crop,out Point clientOffset)
        {
            crop=Rectangle.Empty;
            clientOffset=Point.Empty;
            if (game.Width<1 || game.Height<1 || capturedFrame.Width<1 || capturedFrame.Height<1) return false;
            Rectangle visible=Rectangle.Intersect(game,capturedFrame);
            if (visible.Width<1 || visible.Height<1
                || visible.Left-game.Left>2 || visible.Top-game.Top>2
                || game.Right-visible.Right>2 || game.Bottom-visible.Bottom>2) return false;
            crop=new Rectangle(visible.X-capturedFrame.X,visible.Y-capturedFrame.Y,visible.Width,visible.Height);
            clientOffset=new Point(visible.Left-game.Left,visible.Top-game.Top);
            return true;
        }
        internal bool CommitGeometrySnapshot(WorldGeometrySnapshot geometry,double nowMs,Action<WorldGeometrySnapshot,double> submitViewport=null,
            NativeCompositorSession.CaptureStatus? observation=null)
        {
            Rectangle crop=geometry.Crop;
            Point clientOffset=geometry.ClientOffset;
            Size fullClient=geometry.FullClientSize;
            Size captureSize=geometry.CaptureFrame.Size;
            bool cropChanged=crop!=_crop;
            bool clientGeometryChanged=clientOffset!=_lastClientOffset || fullClient!=_lastFullClientSize || captureSize!=_lastCaptureSize;
            bool captureChanged=observation.HasValue && (observation.Value.Generation!=_mappedGeneration
                || observation.Value.ExtentRevision!=_mappedExtent || observation.Value.AcceptedMapping!=_mappingRevision
                || geometry.OutputScreen.Size!=_mappedOutput);
            if (!cropChanged && !clientGeometryChanged && !captureChanged && !_viewportHeld) return false;
            if(_r1!=null && !CaptureInputBlocked && (cropChanged || clientGeometryChanged || captureChanged))
                _surface?.CancelWorldPointer("capture_mapping_changed");
            // Keep the previous composed image over the reduced-resolution F.
            // A geometry transition must not expose F while awaiting a fresh frame.
            // Initial crop admission or a pure window move (same source size) retains
            // the existing frame fence so static single-paint scenes do not stall.
            double fence=SelectGeometryCropFenceMs(_crop,crop,_viewportHeld,_paintFenceMs,_geometryChangedAtMs,_requiredFrameMs,nowMs);
            if(observation is {} status) {
                ulong nextMapping=checked(_mappingRevision+1);
                // In the root route the worker already owns the full-client
                // mapping. Never override it with an independently derived crop.
                if(GpuRoot)nextMapping=status.AcceptedMapping;
                else if(!_native.TryCommitCapture(geometry,status,nextMapping,fence)) {
                    if(_waitReason==CaptureWaitReason.RenderRefresh) ObservePendingRefresh(_native.ReadCaptureStatus());
                    BeginCaptureWait(PendingPresentationReason(geometryUnverified:true),true);
                    return false;
                }
                _mappingRevision=nextMapping; _mappedGeneration=status.Generation; _mappedExtent=status.ExtentRevision;
                _mappedOutput=geometry.OutputScreen.Size; _wakeCommittedSource=true;
            } else if (submitViewport!=null) submitViewport(geometry,fence);
            else _native.Viewport(geometry,fence);
            _requiredFrameMs=fence;
            _viewportHeld=false;
            _geometryChangedAtMs=double.NaN;
            _crop=crop;
            _lastClientOffset=clientOffset;
            _lastFullClientSize=fullClient;
            _lastCaptureSize=captureSize;
            return true;
        }
        internal static bool TryResolveGeometrySnapshot(Rectangle outputScreen,Rectangle sourceScreen,Rectangle extendedFrame,
            Rectangle windowFrame,Size captureContent,out WorldGeometrySnapshot snapshot,out string rejectionReason)
        {
            if(!TryResolveCaptureFrame(extendedFrame,windowFrame,captureContent,out Rectangle capture)) {
                snapshot=new WorldGeometrySnapshot(outputScreen,Rectangle.Empty,extendedFrame,Rectangle.Empty,Point.Empty);
                rejectionReason="capture_bounds_pending content="+captureContent+" window="+windowFrame;
                return false;
            }
            if(outputScreen.Width<1 || outputScreen.Height<1 || !capture.Contains(outputScreen)) {
                snapshot=new WorldGeometrySnapshot(outputScreen,Rectangle.Empty,capture,Rectangle.Empty,Point.Empty);
                rejectionReason="output_outside_capture";
                return false;
            }
            if(!TryCalculateCrop(sourceScreen,capture,out Rectangle crop,out Point clientOffset)) {
                snapshot=new WorldGeometrySnapshot(outputScreen,sourceScreen,capture,Rectangle.Empty,Point.Empty);
                rejectionReason="source_outside_capture";
                return false;
            }
            rejectionReason=null;
            snapshot=new WorldGeometrySnapshot(outputScreen,sourceScreen,capture,crop,clientOffset);
            return true;
        }
        internal static double SelectGeometryCropFenceMs(Rectangle previousCrop,Rectangle nextCrop,bool viewportHeld,
            double paintFenceMs,double geometryChangedAtMs,double requiredFrameMs,double nowMs)
        {
            if(viewportHeld) return Math.Max(requiredFrameMs,paintFenceMs);
            if(previousCrop.IsEmpty || previousCrop.Size==nextCrop.Size) return requiredFrameMs;
            double resizeFence=double.IsFinite(geometryChangedAtMs) ? geometryChangedAtMs : nowMs;
            return Math.Max(requiredFrameMs,resizeFence);
        }
        private void PlaceBelowHud()
        {
            _overlayOrder?.RestoreNow("world_show");
        }
        internal void RefreshHudPresentations()
        {
            // A viewport handoff retains P and its last composed image. Waiting
            // for a fresh source frame is not loss of the HUD's output endpoint:
            // withdrawing it here briefly re-created three legacy HUD windows.
            // Initial capture, hidden output, session retirement and actual
            // faults still gate ownership; scheduling continues to require ready.
            bool available=!_disposed && !_faulted && _active && _everReady
                && _surface!=null && !_surface.IsDisposed && _surface.IsPresented;
            Rectangle bounds=available
                ? _surface.OutputBounds
                : Rectangle.Empty;
            DamagePresentation.Adopt(_damageRasterScene,bounds,available);
            ResourcePresentation.Adopt(_resourceRasterScene,bounds,available);
            BottomPresentation.Adopt(_bottomRasterScene,bounds,available);
            BuffPresentation.Adopt(_buffRasterScene,bounds,available);
            MainHudPresentation.Adopt(_mainHudRasterScene,bounds,available);
        }
        private void OnGeometryChanged(object sender,EventArgs e)
        {
            if(RecoveryHost!=null) { OnRecoveryLayoutChanged(); return; }
            _schedulingAllowed=false;
            // The current recovery keeps its deadline across overlapping owner and DRS events.
            if (_anchor!=null && !_anchor.IsDisposed && _anchor.ClientSize!=_lastAnchorClientSize) {
                _lastAnchorClientSize=_anchor.ClientSize;
                InvalidateRecoveryReceipt();
                ++_layoutRevision;
                _geometryChangedAtMs=NowMs();
                if (_native!=null && _active && !_crop.IsEmpty) {
                    _paintFenceMs=_geometryChangedAtMs;
                    BeginCaptureWait(CaptureWaitReason.GeometryInvalid,true);
                }
            }
            if(_presentedView is {} presented && !LayoutMatches(presented)) InvalidateLayoutProof();
            if (GpuRoot || _surface==null || _surface.IsDisposed) return;
            if (!SynchronizePresentationDemand()) return;
            Rectangle screen=_anchor.RectangleToScreen(_anchor.ClientRectangle);
            if (screen.Width<1 || screen.Height<1 || _surface.OutputBounds==screen) return;
            // Windows' modal move loop can delay the render timer. Move P in the
            // geometry callback itself, preserving its last full-size image and
            // HWND. Hiding it here exposed the 67% DRS child and black remainder.
            _surface.CancelPointer("geometry_changed");
            _surface.OutputBounds=screen;
            // HUD coordinates are output pixels. Follow P immediately even if
            // WGC is still reporting the previous source extent during the move.
            RefreshHudPresentations();
            LogManager.Log("event=world_compositor_follow P="+screen+" visible="+_surface.IsPresented);
        }
        internal static bool TryResolveCaptureFrame(Rectangle extended,Rectangle window,Size content,out Rectangle frame)
        {
            frame=Rectangle.Empty;
            if(content.Width<=0 || content.Height<=0)return false;
            if(content==extended.Size && content==window.Size && extended!=window)return false;
            if(content==extended.Size){frame=extended;return true;}
            if(content==window.Size){frame=window;return true;}
            return false; // transition/unknown geometry: do not invent an origin
        }
        private void InvalidateLayoutProof()
        {
            ++_layoutRevision;
            InvalidateRecoveryReceipt();
            InvalidatePresentedView();
        }
        private void OnDpiChanged(object sender,DpiChangedEventArgs e)
        {
            if(RecoveryHost==null) InvalidateLayoutProof();
            OnGeometryChanged(sender,e);
        }
        private void OnClosed(object sender,FormClosedEventArgs e) => Dispose();
        // 宿主失活同样撤销在途指针输入：Host 抬共享代次下界，是投影端 WM_KILLFOCUS
        // 本地下界之外的第二道保险。
        private bool IsGameForeground()
        {
            if (_owner.IsDisposed || _owner.WindowState == FormWindowState.Minimized
                || (_owner.IsHandleCreated && IsIconic(_owner.Handle))) return false;
            IntPtr fg = GetForegroundWindow();
            if (fg == IntPtr.Zero) return false;
            GetWindowThreadProcessId(fg, out uint fgPid);
            if (fgPid == (uint)Environment.ProcessId) return true;
            IntPtr flash = _getFlash != null ? _getFlash() : IntPtr.Zero;
            if (flash != IntPtr.Zero)
            {
                GetWindowThreadProcessId(flash, out uint flashPid);
                if (flashPid != 0 && fgPid == flashPid) return true;
            }
            return false;
        }

        internal void SetWorldShakeAppActive(bool active)
        {
            bool focused = active || ((_isAppActive == null || _isAppActive()) && IsGameForeground());
            lock (_weatherCameraLock) _worldShake.SetOwnerFocused(focused);
        }

        private void OnOwnerActivated(object sender,EventArgs e)
        {
            lock (_weatherCameraLock) _worldShake.SetOwnerFocused(true);
        }

        private void OnOwnerDeactivated(object sender,EventArgs e)
        {
            // Sibling owned windows (WebOverlayForm) and the embedded out-of-process Flash
            // window trigger Form.Deactivate without leaving our game session.
            bool focused = _isAppActive != null && IsGameForeground();
            if (!focused) lock (_weatherCameraLock) _worldShake.SetOwnerFocused(false);
            _surface?.CancelPointer("owner_deactivate");
        }

        internal void SetWorldShakeEnabled(bool enabled)
        {
            lock (_weatherCameraLock) _worldShake.SetFeatureEnabled(enabled);
        }

        internal void SetWorldShakePanelBlocked(bool blocked)
        {
            lock (_weatherCameraLock)
            {
                _shakePanelBlocked = blocked;
                if(blocked)_native?.ClearMap();
                _worldShake.SetModalBlocked(blocked || _transitionInputHeld);
            }
            if(blocked) ProtectPendingRefresh();
        }

        internal void SetDamageLegacyFallback(bool fallback)
        {
            lock (_weatherCameraLock)
            {
                _damageLegacyFallback = fallback;
                UpdateWorldShakeDamageReady();
            }
        }

        private void UpdateWorldShakeDamageReady()
        {
            lock (_weatherCameraLock)
                _worldShake.SetDamageWorldAnchorState(DamagePresentation.SupportsSharedWorldTransform, _damageLegacyFallback);
        }

        internal void ObserveWorldShakePause(bool paused)
        {
            lock (_weatherCameraLock) _worldShake.SetSourcePaused(paused);
        }

        internal void ClearWorldShake()
        {
            lock (_weatherCameraLock)
            {
                _shakeRequiredFrameMs = NowMs();
                _worldShake.SetSceneReady(false);
            }
        }

        internal void ObserveWorldShake(CombatFxShakeImpulse[] impulses, float x, float y, float scale)
        {
            lock (_weatherCameraLock)
            {
                try { _worldShake.Observe(impulses, x, y, scale); }
                catch (InvalidOperationException error)
                {
                    _worldShake.SetNativeReady(false);
                    LogManager.Log("event=world_shake_submit_failed " + error.Message);
                }
            }
        }

        private bool PublishCombatFxCapsLocked(int grant)
        {
            if (_combatFxCapsGeneration <= 0) return false;
            try
            {
                bool sent = CombatFxCapabilityChanged?.Invoke(_combatFxCapabilityAdvertised, _worldLightsAdvertised,
                    grant > 0 ? 1 : 0, grant, _combatFxCapsGeneration) == true;
                if (sent && grant != _lastLoggedShakeGrant)
                {
                    _lastLoggedShakeGrant = grant;
                    LogManager.Log("event=world_shake_grant grant=" + grant + " gen=" + _combatFxCapsGeneration);
                }
                return sent;
            }
            catch (Exception error)
            {
                LogManager.Log("event=combat_fx_cap_failed " + error.Message);
                return false;
            }
        }

        private void UpdateCombatFxCapabilities(bool ready, bool sceneReady, double capturedAt)
        {
            bool appFocused = _isAppActive == null || IsGameForeground();
            lock (_weatherCameraLock)
            {
                if (_disposed || _shakeRenderFaulted) return;
                if (_isAppActive != null) _worldShake.SetOwnerFocused(appFocused);
                _worldShake.SetNativeReady(ready && _shakeProfilesReady && _native?.ReadWorldShake() is { Enabled: 1 });
                _worldShake.SetSceneReady(sceneReady && capturedAt >= _shakeRequiredFrameMs);

                bool suppress = IsCombatFxSuppressedForDirectVisual;
                bool desiredLights = !suppress;
                bool desiredSprites = !suppress && _combatFxResourcesReady && _native?.CombatFxReady == true;
                if (ready && _combatFxCapsGeneration > 0 && _worldShake.CapsRetryDue
                    && (!_combatFxCapsPublishedOnce || desiredLights != _worldLightsAdvertised || desiredSprites != _combatFxCapabilityAdvertised)
                    && NowMs()-_lastCombatFxCapAttemptMs >= 500 && CombatFxCapabilityChanged != null)
                {
                    _lastCombatFxCapAttemptMs = NowMs();
                    _worldLightsAdvertised = desiredLights;
                    _combatFxCapabilityAdvertised = desiredSprites;
                    if (!_worldShake.PublishCurrentCaps()) RevokeCombatFx("cap_send_failed");
                    else
                    {
                        _combatFxCapsPublishedOnce = true;
                        RecordDirectVisualCombatFxAudit(desiredSprites, desiredLights);
                        LogManager.Log("event=combat_fx_cap_native sprites="+desiredSprites+" worldLights="+desiredLights
                            +(suppress ? " suppressed=direct_visual" : ""));
                    }
                }

                _worldShake.AdmitIfReady();
            }
        }

        internal void CombatFxConnectionReady(int generation)
        {
            lock (_weatherCameraLock)
            {
                if (_disposed || generation <= 0 || generation == _combatFxCapsGeneration) return;
                _combatFxCapsGeneration = generation;
                _lastCombatFxCapAttemptMs = 0;
                _combatFxCapsPublishedOnce = false;
                _worldShake.SetConnectionReady(true);
                PublishCombatFxCapsLocked(0);
            }
        }
        private double NowMs() => _clock();
        internal void ObserveCombatFx(CombatFxDrawFrame frame,float x,float y,float scale)
        {
            bool failed=false;
            lock(_weatherCameraLock) {
                if (!_worldLightsAdvertised || _native==null) return;
                try {
                    _worldLights.SetCombatFx(frame);
                    SubmitWorldLightsLocked(x,y,scale);
                }
                catch(Exception error) { failed=true;LogManager.Log("event=combat_fx_native_failed "+error.Message); }
            }
            if(failed) RejectCombatFx();
        }
        internal void ClearCombatFx()
        {
            lock(_weatherCameraLock) {
                _worldLights.ClearCombatFx();
                try { SubmitWorldLightsLocked(_lightCameraX,_lightCameraY,_lightCameraScale,immediate:true); }
                catch(Exception error) { LogManager.Log("event=combat_fx_clear_failed "+error.Message); }
            }
        }
        internal void RejectCombatFx() { _combatFxResourcesReady=false;RevokeCombatFx("invalid_or_failed_frame"); }
        internal void CombatFxConnectionLost(int generation)
        {
            lock (_weatherCameraLock)
            {
                if (_combatFxCapsGeneration != generation) return;
                _combatFxCapsGeneration = 0;
                _worldShake.SetConnectionReady(false);
                RevokeCombatFx("socket_disconnected");
            }
        }

        private void RevokeCombatFx(string reason)
        {
            lock (_weatherCameraLock)
            {
                bool advertised = _worldLightsAdvertised || _combatFxCapabilityAdvertised;
                _worldLightsAdvertised = _combatFxCapabilityAdvertised = false;
                _combatFxCapsPublishedOnce = false;
                ClearCombatFx();
                if (!advertised) return;
                bool sent = _worldShake.PublishCurrentCaps();
                LogManager.Log("event=combat_fx_cap_revoke reason="+reason+" sent="+sent);
            }
        }
        private void RejectPlayerHud(string reason,Exception error)
        {
            if(_disposed || _playerHudFaulted)return;
            if(_owner.InvokeRequired) { _owner.BeginInvoke(new Action(()=>RejectPlayerHud(reason,error)));return; }
            _playerHudFaulted=true;
            // Clear every native member before re-enabling legacy windows. A HUD
            // upload fault does not reset its command owner or unknown-write lock.
            try { if(_native!=null)for(int layer=1;layer<=4;layer++)_native.SetHudRaster(layer,IntPtr.Zero,0,0,0,0,0); }
            catch(Exception clearError) { EnterRenderFault("player_hud_retirement_failed",clearError);return; }
            _resourceRasterScene=null;_bottomRasterScene=null;_buffRasterScene=null;_mainHudRasterScene=null;
            ResourcePresentation.Adopt(null,Rectangle.Empty,false);
            BottomPresentation.Adopt(null,Rectangle.Empty,false);
            BuffPresentation.Adopt(null,Rectangle.Empty,false);
            MainHudPresentation.Adopt(null,Rectangle.Empty,false);
            LogManager.Log("event=player_hud_legacy_fallback reason="+reason+" error="+error.GetType().Name);
        }
        private void StopCapture()
        {
            bool hadSession = _native != null || _compositionScene != null || _surface != null
                || _devHudLink != null || _pointerBridge != null;
            long stopStart = hadSession ? Stopwatch.GetTimestamp() : 0;
            bool stopClean = true;
            string stopErrorType = null;
            ResetUiTickAnchor();
            UpdateActiveCompositorTracking(false);
            if (hadSession) DisplayMonitor.Reset(retired: true);
            System.Threading.Interlocked.Exchange(ref _surfaceHwndForProbe, 0L);
            System.Threading.Interlocked.Exchange(ref _recoveryCoverShownQpc, 0L);
            _recoveryCover = false;
            PublishWorldProbeSnapshot();
            _lastCaptureStatusSnapshot = null;
            try
            {
                _devHudLink?.Hide();
                _hudOfferStartedMs=0;
                RetireDevRaster();
                ++_inputSourceRevision;
                if(_r1!=null) {
                    _r1.SetBusinessEligible(false,"source_retired");
                    _r1.AttachNative(null);
                }
                InvalidateRecoveryReceipt();
                _active=false;
                lock (_weatherCameraLock) _worldShake.ResetCapture();
                _sentSceneLightVersion=-1;
                // Same-socket source loss must return visual ownership to Flash.
                RevokeBulletCapability("capture_stopped",true);
                RevokeCombatFx("capture_stopped");
                _combatFxResourcesReady=false;_lastCombatFxCapAttemptMs=0;_combatFxCapsPublishedOnce=false;
                _bulletStylesReady=false;
                _lastBulletCapAttemptMs=0;
                _lastBulletFrameLogTicks=0;
                _surface?.HideOutput();
                _hudCostProfiling=false;_hudCostProfileId=null;
                DamagePresentation.Adopt(null, Rectangle.Empty, false);
                ResourcePresentation.Adopt(null, Rectangle.Empty, false);
                BottomPresentation.Adopt(null, Rectangle.Empty, false);
                BuffPresentation.Adopt(null, Rectangle.Empty, false);
                MainHudPresentation.Adopt(null, Rectangle.Empty, false);
                _damageRasterScene=null;_resourceRasterScene=null;_bottomRasterScene=null;_buffRasterScene=null;_mainHudRasterScene=null;
                if (_weatherCapabilityAdvertised) {
                    _weatherCapabilityAdvertised=false;
                    try { WeatherCapabilityChanged?.Invoke(false); }
                    catch (Exception error) { LogManager.Log("event=world_weather_cap_revoke_failed "+error.Message); }
                }
                _lastWeatherCapAttemptMs=0;
                _lastGeometryRejection=null;
                _preparedLayoutRevision=ulong.MaxValue;
                _recoveryCover=false;
                System.Threading.Interlocked.Exchange(ref _recoveryCoverShownQpc, 0L);
                _revealedWorld=false;
                _lastCaptureGeneration=0;
                _appliedWeatherType=-1; _appliedWeatherIntensity=float.NaN;
                _appliedWeatherQuality=-1; _appliedWeatherSeed=0;
                _appliedWeatherStyleType=-1;
                _appliedAtmospherePreset=-1; _appliedAtmosphereParameters=null;
                _appliedAtmosphereName=null;
                lock (_weatherCameraLock) {
                    _weatherCameraDispatchAllowed=false;
                    _appliedWeatherCameraX=_appliedWeatherCameraY=_appliedWeatherCameraScale=float.NaN;
                    _appliedWeatherGroundMin=_appliedWeatherGroundMax=float.NaN;
                    _weatherCameraX=0; _weatherCameraY=0; _weatherCameraScale=1;
                    _weatherCameraGroundMin=360; _weatherCameraGroundMax=520;
                }
                _streamStalledAt=0;
                _inputRenewRequested=false;_inputClosed=false;
                _mappedGeneration=_mappedExtent=_mappingRevision=_pendingGeneration=_pendingExtent=0;
                _mappedOutput=Size.Empty; _wakeCommittedSource=_freshItemRequested=false;
                _presentedView=null; _budgetPresentationPending=false;
                _waitReason=_faulted ? CaptureWaitReason.TerminalFault : _disposed ? CaptureWaitReason.None : CaptureWaitReason.SourceRebuilt;
                PublishWorldProbeSnapshot();
                _viewportHeld=false; _paintFenceMs=0; _lastClientOffset=Point.Empty; _lastFullClientSize=Size.Empty; _lastCaptureSize=Size.Empty; _geometryChangedAtMs=double.NaN;
                _everReady=false; _frameAdvancing=false; _progressKnown=false;
                _transitionGradeScene=0; _transitionPresentedScene=0; _transitionGradeSubmittedAt=0;
                _transitionPaintRequest=null; _transitionRequestedScene=0;
                _surface?.HideOutput();
                LogDirectFx();
                try { lock (_weatherCameraLock) { _native?.Dispose(); _native=null; } }
                finally {
                    _native=null;
                    _devHudLink?.Dispose();
                    _devHudLink=null;
                    try { _compositionScene?.Dispose(); }
                    finally {
                        _compositionScene=null; _compositionSceneCommitted=false; _overlayOrder?.Dispose(); _overlayOrder=null; _surface?.CancelPointer(); _surface?.Dispose(); _surface=null;
                        if(_pointerBridge!=null)_retiringInput=_pointerBridge.CloseAsync(); _pointerBridge=null; _flash=IntPtr.Zero;
                    }
                }
            }
            catch (Exception ex)
            {
                stopClean = false;
                stopErrorType = ex.GetType().Name;
                throw;
            }
            finally
            {
                if (hadSession)
                {
                    EmitStopCaptureTeardownSpanSafe(stopStart, stopClean, stopErrorType);
                }
            }
        }

        private static void EmitStopCaptureTeardownSpanSafe(long stopStart, bool clean, string errorType)
        {
            // A009: Best-effort non-throwing emission so diagnostic failures never replace original teardown exceptions.
            try
            {
                long stopEnd = Stopwatch.GetTimestamp();
                double stopMs = Math.Round((stopEnd - stopStart) * 1000.0 / Stopwatch.Frequency, 3);
                int tid = Environment.CurrentManagedThreadId;
                LogManager.EnqueuePerfEvent(
                    "teardown_span",
                    1,
                    stopEnd,
                    tid,
                    () => new JObject
                    {
                        ["component"] = "world_compositor",
                        ["phase"] = "stop_capture",
                        ["durationMs"] = stopMs,
                        ["clean"] = clean,
                        ["errorType"] = errorType != null ? (JToken)errorType : JValue.CreateNull(),
                        ["detail"] = JValue.CreateNull()
                    },
                    highPriority: true);
            }
            catch
            {
                // Swallow diagnostic emission exceptions.
            }
        }
        public void Dispose()
        {
            // Owner teardown ends the game/socket lifetime. Attempt one final
            // synchronous revoke; do not create a detached retry worker.
            if (_disposed) return; _disposed=true;
            ResetUiTickAnchor();
            UpdateActiveCompositorTracking(false);
            System.Threading.Interlocked.Exchange(ref _surfaceHwndForProbe, 0L);
            System.Threading.Interlocked.Exchange(ref _recoveryCoverShownQpc, 0L);
            System.Threading.Interlocked.Exchange(ref _lastOnTickQpc, 0L);
            _recoveryCover = false;
            _worldDiagSnapshot = WorldDiagSnapshot.Empty;
            _freezeProbeWorldRegistration?.Dispose();
            _freezeProbeWorldRegistration = null;
            _recovery.Terminate(); _timer.Stop(); StopCapture(); _timer.Dispose();
            DamagePresentation.Changed -= UpdateWorldShakeDamageReady;
            DamagePresentation.Dispose();
            ResourcePresentation.Dispose();
            BottomPresentation.Dispose();
            BuffPresentation.Dispose();
            MainHudPresentation.Dispose();
            _owner.LocationChanged-=OnGeometryChanged; _owner.SizeChanged-=OnGeometryChanged;
            _owner.VisibleChanged-=OnPresentationVisibilityChanged;
            _owner.DpiChanged-=OnDpiChanged; _owner.FormClosed-=OnClosed;
            _owner.Activated-=OnOwnerActivated; _owner.Deactivate-=OnOwnerDeactivated;
            _anchor.SizeChanged-=OnGeometryChanged; _anchor.LocationChanged-=OnGeometryChanged;
            if(_anchor!=_owner) _anchor.VisibleChanged-=OnPresentationVisibilityChanged;
        }
        [StructLayout(LayoutKind.Sequential)] private struct Rect { public int Left,Top,Right,Bottom; public Rectangle Rectangle=>Rectangle.FromLTRB(Left,Top,Right,Bottom); }
        [DllImport("dwmapi.dll")] private static extern int DwmGetWindowAttribute(IntPtr hwnd,int attribute,out Rect value,int size);
        [DllImport("user32.dll")] private static extern IntPtr GetWindow(IntPtr hwnd,uint command);
        [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hwnd,out uint processId);
        [DllImport("user32.dll")] [return:MarshalAs(UnmanagedType.Bool)] private static extern bool IsWindow(IntPtr hwnd);
        [DllImport("user32.dll")] [return:MarshalAs(UnmanagedType.Bool)] private static extern bool IsIconic(IntPtr hwnd);
        [DllImport("user32.dll")] [return:MarshalAs(UnmanagedType.Bool)] private static extern bool SetWindowPos(IntPtr hwnd,IntPtr after,int x,int y,int w,int h,uint flags);
        [DllImport("user32.dll")] private static extern bool GetClientRect(IntPtr hwnd,out Rect rect);
        [DllImport("user32.dll")] private static extern bool ClientToScreen(IntPtr hwnd,ref Point point);
        [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr hwnd,out Rect rect);
    }
}
