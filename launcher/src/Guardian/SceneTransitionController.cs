using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Windows.Forms;
using CF7Launcher.Guardian.InputOwnership;
using CF7Launcher.Tasks;
using CF7Launcher.Diagnostic;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Guardian
{
    // Owns display admission, HWND order and an already-existing capture fence.
    // A settlement may lend this same endpoint to PanelHost while scene capture continues.
    internal sealed partial class SceneTransitionController : IDisposable
    {
        private readonly Form _owner;
        private readonly Control _anchor;
        private readonly Func<bool> _admitted;
        private readonly Func<long,bool> _scenePresented;
        private readonly Func<IntPtr,bool> _handoffFocus;
        private Func<bool> _passiveResumeEligible;
        internal void ConfigurePassiveResume(Func<bool> eligible) => _passiveResumeEligible=eligible;
        private Func<JObject> _progressProvider;
        internal void ConfigureProgressProvider(Func<JObject> provider) => _progressProvider=provider;
        private readonly Action<bool> _holdWorldInput;
        private readonly SceneTransitionPresentationPolicy _presentationPolicy;
        private readonly Func<bool> _characterCreateEntryPending;
        private readonly Func<bool> _captureErrorVisible;
        private readonly CompositionHelpSurface _surface;
        private readonly SceneTransitionBackingForm _fallback;
        private readonly OverlayBase[] _overlays;
        private readonly Timer _timer = new() { Interval=25 };
        private sealed class TransitionDiagSnapshot
        {
            internal static readonly TransitionDiagSnapshot Inactive = new TransitionDiagSnapshot(false, null);
            internal readonly bool Active;
            internal readonly string Phase;

            internal TransitionDiagSnapshot(bool active, string phase)
            {
                Active = active;
                Phase = phase;
            }
        }
        private long _lastTransitionTimerTickQpc;
        private volatile bool _transitionActive;
        private volatile string _transitionPhase;
        private volatile TransitionDiagSnapshot _transitionDiagSnapshot = TransitionDiagSnapshot.Inactive;
        private IDisposable _freezeProbeTransitionRegistration;
        internal Func<long> _probeQpcForTests;

        private long ReadProbeQpc() => _probeQpcForTests != null ? _probeQpcForTests() : Stopwatch.GetTimestamp();

        private void UpdateTransitionProbeSnapshot()
        {
            bool active;
            string phase;
            if (_disposed)
            {
                active = false;
                phase = null;
            }
            else if (_resumeScene > 0)
            {
                active = true;
                phase = "settlement_resume";
            }
            else
            {
                active = OwnsCurtain;
                if (active)
                {
                    JToken phaseToken = _latest?["phase"];
                    string rawPhase = phaseToken != null && phaseToken.Type == JTokenType.String
                        ? phaseToken.Value<string>()
                        : null;
                    phase = string.IsNullOrEmpty(rawPhase) ? null : rawPhase;
                }
                else
                {
                    phase = null;
                }
            }

            _transitionActive = active;
            _transitionPhase = phase;
            TransitionDiagSnapshot prev = _transitionDiagSnapshot;
            if (prev.Active == active && string.Equals(prev.Phase, phase, StringComparison.Ordinal))
                return;
            _transitionDiagSnapshot = active ? new TransitionDiagSnapshot(true, phase) : TransitionDiagSnapshot.Inactive;
        }

        private SceneTransitionProbeState ReadSceneTransitionProbeState()
        {
            if (_disposed) return default;
            TransitionDiagSnapshot snap = _transitionDiagSnapshot;
            long lastTickQpc = System.Threading.Interlocked.Read(ref _lastTransitionTimerTickQpc);
            double? lastTickAgeMs = lastTickQpc > 0
                ? Math.Max(0.0, (ReadProbeQpc() - lastTickQpc) * 1000.0 / Stopwatch.Frequency)
                : null;
            return new SceneTransitionProbeState(snap.Active, snap.Phase, lastTickAgeMs);
        }

        private void OnTransitionTimerTick(object sender, EventArgs e)
        {
            if (!_disposed)
                System.Threading.Interlocked.Exchange(ref _lastTransitionTimerTickQpc, ReadProbeQpc());
            Tick();
        }
        private JObject _latest, _pendingAction;
        private string _posted, _identity;
        private SessionInputAuthority _battleDoorInput;
        private int _battleDoorRequest;
        private JToken _battleDoorOffer;
        internal void ConfigureBattleDoorInput(SessionInputAuthority input) => _battleDoorInput=input;
        private long _projectionEpoch=-1;
        private bool _disposed, _preparing, _revealed, _recovering, _covered, _orderQueued;
        private int _attempts;
        private DateTime _retryAt;
        internal readonly SceneTransitionTask Task;
        private long _retainedScene, _resumeScene;
        private string _resumeClose, _resumeInstance;
        private Action _resumeTail;
        private Action<long> _requireFreshFrame = _ => {};
        internal bool OwnsCurtain => _resumeScene>0 || (_intro!=null ? _intro.CoverRequired : _latest!=null && !_revealed);
        // A revealed Web surface is not the AS2 timeline's terminal receipt. Pausing
        // before hide can freeze either the fresh-world capture or frames 30..36.
        internal bool BlocksOrdinaryPanelOpen => _resumeScene>0 || _latest!=null
            && !(_intro?.TimelineRetired==true && _latest.Value<string>("phase")=="intro");
        internal bool SettlementResumePending => _resumeScene>0;
        internal void ConfigurePresentationFence(Action<long> requireFreshFrame) => _requireFreshFrame=requireFreshFrame;
        internal bool DeferSettlementResumeTail(Action tail) {
            if(_resumeScene<=0) return false;
            _resumeTail+=tail;
            return true;
        }
        internal event Action CurtainReleased;
        internal event Action PanelAdmissionAvailable;
        internal event Action SceneCompleted;
        internal event Action<JObject> SettlementRequest;
        internal event Action SettlementTransportFailed;
        internal CompositionHelpSurface SettlementSurface => _surface;
        private bool _handoffSent;
        private Func<bool> _exclusivePresentation = () => false;
        private Func<IntPtr, bool> _handoffExclusiveForeground;
        private Func<long, bool> _allowHeadlessReveal;
        private BookshelfReturnPresentation _bookshelfReturn;
        internal bool AllowsHeadlessPresentation => _presentationPolicy.AllowsHeadlessPresentation;
        internal void ConfigureHeadlessTransitionFallback(Func<long, bool> allowHeadlessReveal) => _allowHeadlessReveal = allowHeadlessReveal;
        internal void ConfigureBookshelfReturn(BookshelfReturnPresentation presentation) => _bookshelfReturn = presentation;
        internal bool BookshelfReturnLoading => _bookshelfReturn?.Loading == true;
        private bool BookshelfVisible => _bookshelfReturn?.CanPresent == true && _admitted()
            && _owner.Visible && (_presentationPolicy.AllowsHeadlessPresentation
                || (_owner.WindowState != FormWindowState.Minimized && (_bookshelfReturn.OwnsForeground || _surface.CanRestoreGameFocus)));
        internal void RestoreRetainedBookshelfOrder() { if (!_disposed && BookshelfVisible) _bookshelfReturn.RestoreOrder(); }
        internal void ConfigureExclusivePresentation(Func<bool> active, Func<IntPtr, bool> handoffForeground = null)
        {
            _exclusivePresentation = active;
            _handoffExclusiveForeground = handoffForeground;
        }

        internal void ConfigureModifierForeground(Func<IntPtr, bool> ownsForeground)
        {
            // The independent modifier can be foreground when a room curtain begins.
            // Only presentation accepts it. Keyboard handoff still uses the exact curtain or root.
            _surface.SetModifierForegroundForTransition(foreground => Task.Connected
                && _latest?.Value<long>("version") == 1
                && _resumeScene == 0 && _surface.SettlementInstance.Length == 0
                && ownsForeground(foreground));
        }

        internal static bool AllowsFocusHandoff(bool requested, bool admitted, bool exclusive) => requested && admitted && !exclusive;
        internal static bool IsExclusivePresentation(string panel, string instance) => panel == "book-comic" && !string.IsNullOrEmpty(instance);
        internal bool CanAdmitSettlement(string initJson) {
            if(_disposed || !_surface.Ready || !Task.Connected || _latest?.Value<bool?>("reportHandoff")!=true
                || _latest.Value<bool?>("reportVisible")!=true || _surface.SettlementInstance.Length>0) return false;
            try {
                var init=JObject.Parse(initJson);
                return init.Value<string>("sourceKind")=="stage_settlement"
                    && JToken.DeepEquals(init["report"],_latest["report"]);
            } catch { return false; }
        }
        internal void ReleaseSettlement(string closePayload=null) {
            if(_resumeScene>0) {
                if(closePayload!=null) return;
                FinishSettlementResume();
            }
            long scene=_preparedScene>0 ? _preparedScene : _retainedScene;
            if(closePayload!=null && (_latest==null || _handoffSent) && scene>0
                && _surface.SettlementInstance.Length>0 && _currentScene(scene)) {
                // The authority close is already committed. Keep only the old view;
                // ingress is blocked until a fresh full-window world is presented.
                _resumeScene=scene; _resumeClose=closePayload; _resumeInstance=_surface.SettlementInstance;
                UpdateTransitionProbeSnapshot();
                _holdWorldInput(true); _requireFreshFrame(scene);
                LogManager.Log("event=scene_settlement_resume_wait scene="+scene);
                return;
            }
            if(closePayload!=null) _surface.TryPostTransitionPanel(closePayload);
            _surface.ReleaseSettlementBinding();
            if(_latest!=null && !_handoffSent) Task.ReportClosed();
            if(_latest==null || _handoffSent) HidePresentation(handoff:true);
        }
        private void FinishSettlementResume() {
            if(_resumeScene<=0) return;
            long scene=_resumeScene;
            string close=_resumeClose, instance=_resumeInstance;
            var tail=_resumeTail;
            _resumeScene=0; _resumeClose=null; _resumeInstance=null; _resumeTail=null;
            UpdateTransitionProbeSnapshot();
            if(_surface.SettlementInstance==instance) {
                _surface.TryPostTransitionPanel(close);
                _surface.ReleaseSettlementBinding();
                // The exact close transaction returned the root before retiring this endpoint.
                HidePresentation(handoff:false);
            }
            _holdWorldInput(_latest!=null && !_revealed);
            tail?.Invoke();
            CurtainReleased?.Invoke();
            if(!BlocksOrdinaryPanelOpen) PanelAdmissionAvailable?.Invoke();
            LogManager.Log("event=scene_settlement_resume_released scene="+scene);
        }

        internal SceneTransitionController(Form owner, Control anchor, string projectRoot,
            Action<Action> dispatch, Func<string,bool> send, Func<bool> admitted,
            Func<long,bool> scenePresented, Func<IntPtr,bool> handoffFocus, IEnumerable<OverlayBase> overlays, Action<bool> holdWorldInput,
            string profileRoot = null, SceneTransitionPresentationPolicy presentationPolicy = null,
            Func<bool> characterCreateEntryPending = null, Func<bool> captureErrorVisible = null)
        {
            _presentationPolicy=presentationPolicy ?? SceneTransitionPresentationPolicy.Interactive;
            _characterCreateEntryPending=characterCreateEntryPending;
            _captureErrorVisible=captureErrorVisible;
            _owner=owner; _anchor=anchor; _admitted=admitted; _scenePresented=scenePresented; _handoffFocus=handoffFocus;
            _holdWorldInput=holdWorldInput;
            _overlays=overlays.Where(o=>o!=null).Distinct().ToArray();
            _fallback=new SceneTransitionBackingForm(_presentationPolicy) {Owner=owner,FormBorderStyle=FormBorderStyle.None,ShowInTaskbar=false,
                StartPosition=FormStartPosition.Manual,BackColor=Color.Black,KeyPreview=true,Text="CF7 Transition Recovery"};
            _surface=new CompositionHelpSurface(owner,Path.Combine(projectRoot,"launcher","web"),
                profileRoot ?? Path.Combine(projectRoot,"tmp","unified-live-entry","web-profile"),transition:true,
                presentationPolicy:_presentationPolicy,transitionBacking:_fallback);
            _fallback.Controls.Add(new Label {Dock=DockStyle.Fill,TextAlign=ContentAlignment.MiddleCenter,
                ForeColor=Color.White,BackColor=Color.Black,Font=new Font("Microsoft YaHei",14),
                Text="正在准备加载画面…\n请稍候"});
            _fallback.KeyDown+=(_,e)=>{e.Handled=true;e.SuppressKeyPress=true;};
            Task=new SceneTransitionTask(dispatch,Present,Hide,send);
            _surface.TransitionMessage+=OnMessage;
            _surface.SettlementMessage+=p=> {
                if(_resumeScene>0) return;
                if(p.Value<string>("type")=="scene_transition_report_presented") ObserveSettlementPresented(p);
                else if(!_disposed && Task.Connected && _admitted()) SettlementRequest?.Invoke(p);
            };
            _surface.TransitionFailed+=()=> {
                if(_surface.SettlementInstance.Length>0) SettlementTransportFailed?.Invoke();
                // COM callback only marks failure. Rebuild is deferred to the next UI tick.
                _recovering=true; _posted=null; _revealed=false; _covered=false; _retryAt=DateTime.UtcNow.AddMilliseconds(750);
                UpdateTransitionProbeSnapshot();
            };
            foreach(var overlay in _overlays) overlay.PresentationChanged+=OnOverlayPresented;
            _freezeProbeTransitionRegistration = UiFreezeProbe.RegisterSceneTransitionDiagnostics(ReadSceneTransitionProbeState);
            _timer.Tick+=OnTransitionTimerTick; _timer.Start();
        }
        private void Present(JObject p) {
            ObserveBattleDoorProjection(p);
            bool panelAdmissionBlocked=BlocksOrdinaryPanelOpen;
            ObserveIntro(p);
            if(_resumeScene>0) FinishSettlementResume();
            if(p.Value<string>("phase")=="reveal" && (_latest?.Value<string>("phase")!="reveal"
                || _latest?.Value<long>("targetScene")!=p.Value<long>("targetScene")
                || _projectionEpoch!=Task.Epoch || _identity!=p.Value<string>("requestId")))
                _requireFreshFrame(p.Value<long>("targetScene"));
            if(_latest?.Value<long>("targetScene")!=p.Value<long>("targetScene") || _projectionEpoch!=Task.Epoch
                || _latest?.Value<string>("requestId")!=p.Value<string>("requestId")) {
                _preparedScene=0;
                if(Task.Connected) _revealed=false;
            }
            string identity=p.Value<string>("requestId");
            if(identity!=_identity || _projectionEpoch!=Task.Epoch) {
                InputLatencyProbe.Current?.BeginTransition(identity, Task.Epoch, p.Value<string>("phase"));
                if(_surface.SettlementInstance.Length==0 || _settlementReceipt?.Value<string>("runId")!=p["report"]?.Value<string>("runId"))
                    _settlementReceipt=null;
                if(identity!=_identity || Task.Connected) _covered=false;
                _identity=identity; _projectionEpoch=Task.Epoch;
                if(Task.Connected || identity!=_latest?.Value<string>("requestId")) _revealed=false;
                _posted=null; _pendingAction=null;
                _handoffSent=false;
                if(!_surface.Ready) { _attempts=0; _retryAt=DateTime.MinValue; }
                LogManager.Log("event=scene_transition_begin id="+identity+" image="+p.Value<string>("imageId"));
            }
            if(_revealed && p.Value<string>("phase")!="reveal") _revealed=false;
            InputLatencyProbe.Current?.SetPhase(p.Value<string>("phase"));
            _latest=p; UpdateTransitionProbeSnapshot(); _holdWorldInput(OwnsCurtain); Tick();
            UpdateTransitionProbeSnapshot();
            if(panelAdmissionBlocked && !BlocksOrdinaryPanelOpen) PanelAdmissionAvailable?.Invoke();
        }
        private void ObserveBattleDoorProjection(JObject p)
        {
            string identity=p.Value<string>("requestId");
            string phase=p.Value<string>("phase");
            var descriptor=p["doorCarry"];
            if(Task.Connected && (_identity!=identity || _projectionEpoch!=Task.Epoch)
                && int.TryParse(identity.AsSpan(3), NumberStyles.None, CultureInfo.InvariantCulture, out int request))
            {
                _battleDoorRequest=request;
                _battleDoorOffer=descriptor?.DeepClone();
                BattleDoorOffer offer=null;
                if(phase=="cover" && BattleDoorOffer.TryRead(descriptor,out var verified)
                    && p.Value<long>("targetScene")==verified.SourceScene)
                    offer=verified;
                _battleDoorInput?.ObserveBattleDoorCover(request,offer);
            }
            if(!Task.Connected || phase=="error" || !JToken.DeepEquals(_battleDoorOffer,descriptor))
                _battleDoorInput?.AbandonBattleDoor(_battleDoorRequest,"projection_changed");
            if(p.Value<long>("version")==4)
            {
                p["version"]=1;
                p.Remove("doorCarry");
            }
        }
        private long _preparedScene;
        private JObject _settlementReceipt;
        private Func<JObject,bool> _validateSettlementReceipt=_=>false;
        private Func<long,bool> _currentScene=_=>false;
        internal void ConfigureSettlement(Func<JObject,bool> validate,Func<long,bool> currentScene) {
            _validateSettlementReceipt=validate; _currentScene=currentScene;
        }
        internal void ObserveSettlementPresented(JObject p) {
            if(_disposed || _latest?.Value<bool?>("reportHandoff")!=true || !_validateSettlementReceipt(p)
                || p.Value<string>("runId")!=_latest["report"]?.Value<string>("runId")) return;
            _settlementReceipt=(JObject)p.DeepClone(); TryCompleteReportHandoff();
        }
        private bool TryCompleteReportHandoff() {
            if(_revealed || _latest?.Value<bool?>("reportHandoff")!=true || _settlementReceipt==null || !Task.Connected
                || _preparedScene!=_latest.Value<long>("targetScene") || !_currentScene(_preparedScene)
                || _settlementReceipt.Value<string>("runId")!=_latest["report"]?.Value<string>("runId")
                || !_validateSettlementReceipt(_settlementReceipt)) return false;
            if(!Task.CompleteReportHandoff()) return false;
            _handoffSent=true; _revealed=true;
            UpdateTransitionProbeSnapshot();
            LogManager.Log("event=scene_transition_settlement_ready id="+_identity+" panel="+_settlementReceipt.Value<string>("panelInstanceId"));
            return true;
        }
        private async void Prepare() {
            if(_disposed || _preparing || _surface.Ready || _surface.SettlementInstance.Length>0 || _attempts>=3 || DateTime.UtcNow<_retryAt) return;
            _preparing=true; _attempts++;
            try {
                await _surface.PrepareAsync();
                if(!_disposed) { _posted=null; _recovering=false; _attempts=0; }
            } catch(Exception e) {
                if(!_disposed) { _recovering=true; _retryAt=DateTime.UtcNow.AddSeconds(2);
                    LogManager.Log("event=scene_transition_prepare_failed attempt="+_attempts+" error="+e.Message); }
            } finally { _preparing=false; }
        }
        private Rectangle Bounds() => _anchor.RectangleToScreen(_anchor.ClientRectangle);
        private bool BackgroundCurtainAllowed => _presentationPolicy.AllowsBackgroundCurtain(_latest,Task.Connected,
            _surface.SettlementInstance.Length>0,_bookshelfReturn?.Active==true,_exclusivePresentation());
        // The tutorial needs the painted cover before the launch flow can reveal gameplay.
        private bool CurtainCanPresent => _presentationPolicy.CanPresentCurtain(
            _admitted() || (Task.HasConnectedOrdinaryCurtain && _characterCreateEntryPending?.Invoke() == true), _owner.Visible,
            _owner.WindowState==FormWindowState.Minimized,Task.Connected,
            _surface.CanPresentTransitionFromForeground,BackgroundCurtainAllowed);
        private void Tick() {
            using var latency = InputLatencyProbe.Measure("transition_tick");
            if(_disposed || _owner.IsDisposed || _anchor.IsDisposed) return;
            try {
            if(YieldToCaptureError()) return;
            if(_resumeScene>0) {
                if(Task.Connected && _currentScene(_resumeScene) && _scenePresented(_resumeScene)) {
                    FinishSettlementResume();
                    return;
                }
                if(_admitted() && _owner.Visible && (_presentationPolicy.AllowsHeadlessPresentation
                        || (_owner.WindowState!=FormWindowState.Minimized && _surface.CanRestoreGameFocus))
                    && !_exclusivePresentation()) {
                    if(_recovering || !_surface.Ready) {
                        _fallback.Bounds=Bounds();
                        if(!_fallback.Visible) _fallback.Show();
                    } else _surface.PresentTransition(Bounds(), _presentationPolicy.AllowsHeadlessPresentation);
                    RestoreWindowOrder();
                } else { _fallback.Hide(); _surface.SuppressTransition(); }
                return;
            }
            if(TickIntro())return;
            _bookshelfReturn?.RetryPauseRestore();
            if (_exclusivePresentation()) {
                if (!_presentationPolicy.NonActivating && (_fallback.Visible || _surface.Visible) && _admitted()) {
                    IntPtr foreground = _surface.CaptureGameForeground();
                    if (foreground != IntPtr.Zero && _handoffExclusiveForeground?.Invoke(foreground) != true)
                        _handoffFocus(foreground);
                }
                if (_fallback.Visible) _fallback.Hide();
                _surface.SuppressTransition();
                return;
            }
            if (_bookshelfReturn?.Active == true)
            {
                // A return receipt may arrive after the ordinary curtain has gained focus.
                // Hand off that exact foreground before hiding it; never take focus from another app.
                if (!_presentationPolicy.NonActivating && (_fallback.Visible || _surface.Visible) && _bookshelfReturn.CanPresent && _admitted())
                {
                    IntPtr foreground = _surface.CaptureGameForeground();
                    if (foreground != IntPtr.Zero) _handoffFocus(foreground);
                }
                _fallback.Hide(); _surface.SuppressTransition();
                if (!BookshelfVisible) return;
                RestoreRetainedBookshelfOrder();
                if (_latest != null && !_revealed)
                {
                    var bookProjection = (JObject)_latest.DeepClone();
                    bookProjection["connected"] = Task.Connected; bookProjection["generation"] = Task.Epoch;
                    bookProjection["revealAllowed"] = Task.Connected && bookProjection.Value<string>("phase") == "reveal"
                        && _scenePresented(bookProjection.Value<long>("targetScene"));
                    // The retained endpoint owns its own delivery/acknowledgement cache.
                    // An accepted Web post is not proof that foreground-gated presentation was accepted.
                    _bookshelfReturn.Post(bookProjection);
                }
                return;
            }
            Prepare();
            if(_latest==null || _revealed) {
                if(_surface.SettlementInstance.Length>0 && _surface.Ready) {
                    if(_admitted() && _owner.Visible && (_presentationPolicy.AllowsHeadlessPresentation
                        || (_owner.WindowState!=FormWindowState.Minimized && _surface.CanRestoreGameFocus)))
                        _surface.PresentTransition(Bounds(), _presentationPolicy.AllowsHeadlessPresentation);
                    else _surface.SuppressTransition();
                }
                return;
            }
            if(TryCompleteReportHandoff()) return;
            bool visible=CurtainCanPresent;
            if(!visible) { if(_fallback.Visible)_fallback.Hide(); _surface.SuppressTransition(); return; }
            Rectangle bounds=Bounds();
            if(bounds.Width<1 || bounds.Height<1) return;
            // Admission precedes Web delivery/decode. Keep an opaque backing until the
            // current endpoint has painted this curtain, even when it was already warm.
            if(!_covered || !_surface.Ready || _recovering) {
                if(_fallback.Bounds!=bounds) _fallback.Bounds=bounds;
                if(!_fallback.Visible) { _fallback.Show(); if(!_presentationPolicy.NonActivating) _fallback.Activate(); }
            }
            if(!_surface.Ready || _recovering) { RestoreWindowOrder(); return; }
            if(!_surface.PresentTransition(bounds,BackgroundCurtainAllowed)) return;
            var projection=(JObject)_latest.DeepClone();
            projection["type"]="scene_transition"; projection["connected"]=Task.Connected;
            projection["generation"]=Task.Epoch;
            projection["revealAllowed"]=Task.Connected && projection.Value<long>("version")!=3 && projection.Value<string>("phase")=="reveal"
                && _scenePresented(projection.Value<long>("targetScene"));
            if(projection.Value<bool>("revealAllowed") && projection.Value<bool?>("reportVisible")==true) {
                _preparedScene=projection.Value<long>("targetScene"); Task.ScenePrepared();
            }
            projection["reportReady"]=Task.Connected && _preparedScene==projection.Value<long>("targetScene")
                && _currentScene(_preparedScene);
            if (Task.ReportHandoffRejected) projection["reportHandoffRejected"]=true;
            projection["rewardReady"]=Task.Connected && _covered;
            var cinemaProgress=_progressProvider?.Invoke();
            if(cinemaProgress!=null) projection["cinemaProgress"]=cinemaProgress;
            string signature=projection.ToString(Formatting.None);
            if(signature!=_posted && _surface.PostTransition(projection)) {
                _posted=signature;
                LogManager.Log("event=scene_transition_project id="+_identity+" phase="+projection.Value<string>("phase")
                    +" revision="+projection.Value<int>("revision")+" reveal="+projection.Value<bool>("revealAllowed"));
            }
            if(_presentationPolicy.AllowsHeadlessPresentation
                && !_revealed
                && projection.Value<bool>("revealAllowed")
                && projection.Value<bool?>("reportVisible") != true
                && projection.Value<long>("version") != 3
                && _allowHeadlessReveal != null
                && _allowHeadlessReveal(projection.Value<long>("targetScene"))) {
                var synthetic = new JObject {
                    ["type"] = "scene_transition_presented",
                    ["requestId"] = _identity,
                    ["revision"] = _latest.Value<int>("revision"),
                    ["generation"] = Task.Epoch,
                    ["kind"] = "revealed"
                };
                if (Task.Presented(synthetic)) {
                    _battleDoorInput?.ObserveBattleDoorReveal(_battleDoorRequest,projection.Value<long>("targetScene"));
                    _revealed = true;
                    UpdateTransitionProbeSnapshot();
                    HidePresentation(handoff: true);
                    CurtainReleased?.Invoke();
                    LogManager.Log("event=scene_transition_headless_revealed id=" + _identity + " scene=" + projection.Value<long>("targetScene"));
                    return;
                }
            }
            RestoreWindowOrder();
            TryRetireIntroUnderCover();
            if(_pendingAction!=null && _surface.TransitionInputReleased) {
                var action=_pendingAction; _pendingAction=null; Task.Action(action);
            }
            } finally { UpdateTransitionProbeSnapshot(); }
        }
        private void OnMessage(JObject p) {
            if(_disposed || _resumeScene>0 || _latest==null || !Task.Connected || _captureErrorVisible?.Invoke()==true) return;
            string type=p["type"]?.Type==JTokenType.String?p.Value<string>("type"):null;
            if(type=="scene_transition_action" ? !Task.MatchesWebAction(p) : !Task.MatchesWeb(p)) return;
            if(type=="scene_transition_report_view") {
                // Optional bounded diagnostics; the live DOM already owns its reading state.
                return;
            }
            // Automatic reward admission can arrive during Alt+Tab. Queue it until Tick's
            // existing foreground gate is satisfied; never open the ordinary panel while away.
            if(type=="scene_transition_action") {
                if(_surface.Visible || p["verb"]?.Type==JTokenType.String && p.Value<string>("verb")=="manageReport") _pendingAction=p;
                return;
            }
            if(!_surface.Visible) return;
            if(_presentationPolicy.NonActivating && !_presentationPolicy.AllowsHeadlessPresentation && (!CurtainCanPresent || !SceneTransitionWindowOrder.IsPresented(_surface))) return;
            if(type!="scene_transition_presented") return;
            string kind=p["kind"]?.Type==JTokenType.String?p.Value<string>("kind"):null;
            if(kind=="covered") { if(Task.Presented(p)) { _covered=true; if(_intro?.State!="failed")_fallback.Hide(); } }
            else if(kind=="revealed" && _latest.Value<bool?>("reportVisible")!=true && _latest.Value<string>("phase")=="reveal"
                && _scenePresented(_latest.Value<long>("targetScene"))) {
                if(!Task.Presented(p)) return;
                _battleDoorInput?.ObserveBattleDoorReveal(_battleDoorRequest,_latest.Value<long>("targetScene"));
                _revealed=true; UpdateTransitionProbeSnapshot(); HidePresentation(handoff:true);
                CurtainReleased?.Invoke();
                LogManager.Log("event=scene_transition_revealed id="+_identity+" scene="+_latest.Value<long>("targetScene"));
            }
        }
        private void OnOverlayPresented() {
            if(_disposed || _orderQueued || _latest==null || _revealed || !_owner.IsHandleCreated || _owner.IsDisposed) return;
            _orderQueued=true;
            try {
                _owner.BeginInvoke((Action)(()=> {
                    _orderQueued=false;
                    // A hide, disconnect or Alt+Tab may happen before this callback.
                    if(!_disposed && _latest!=null && !_revealed && CurtainCanPresent)
                        RestoreWindowOrder();
                }));
            } catch(InvalidOperationException) { _orderQueued=false; }
        }
        private void RestoreWindowOrder() {
            if (_captureErrorVisible?.Invoke()==true || _exclusivePresentation() || _bookshelfReturn?.Active == true) return;
            bool showSurface=_surface.Active && !_recovering;
            if(_fallback.Visible) SceneTransitionWindowOrder.RaiseIfCovered(_fallback,_owner,
                showSurface && _surface.Visible ? _surface.Handle : IntPtr.Zero,
                preserveForeignOrder:_presentationPolicy.NonActivating);
            if(showSurface) _surface.RaiseTransition();
        }
        private bool YieldToCaptureError() {
            if(_captureErrorVisible?.Invoke()!=true) return false;
            // Retry lives inside the owner. Yield both top-level windows without
            // retiring the projection, acknowledging reveal or releasing input.
            if(!_presentationPolicy.NonActivating && (_fallback.Visible || _surface.Visible) && _admitted())
                HandoffCurtainForeground();
            if(_fallback.Visible) _fallback.Hide();
            _surface.SuppressTransition();
            return true;
        }
        private void HandoffCurtainForeground() {
            // Hiding the active curtain first lets another application become foreground.
            // Pin the live foreground and hand it to the game root before any Hide call.
            // The existing primitive checks that exact HWND again and never retries against
            // a foreign foreground window; an intentional Alt+Tab remains untouched.
            IntPtr foreground=_surface.CaptureGameForeground();
            if (foreground != IntPtr.Zero && !_handoffFocus(foreground))
                LogManager.Log("event=scene_transition_root_handoff_failed id="+_identity);
        }
        private void HidePresentation(bool handoff) {
            if(!_presentationPolicy.NonActivating
                && AllowsFocusHandoff(handoff, _admitted(), _exclusivePresentation() || _bookshelfReturn?.Active == true)) {
                HandoffCurtainForeground();
            }
            _surface.HideTransition(); _fallback.Hide();
            _holdWorldInput(false);
        }
        private void Hide() {
            if(_disposed || _latest==null) return;
            if(!_revealed) _battleDoorInput?.AbandonBattleDoor(_battleDoorRequest,"cover_retired");
            using var latency = InputLatencyProbe.Measure("transition_hide");
            RetireIntro();
            bool retained=_surface.SettlementInstance.Length>0;
            bool complete=_handoffSent && _preparedScene>0 && _currentScene(_preparedScene);
            if(retained && complete) _retainedScene=_preparedScene;
            bool held=_latest!=null && !_revealed;
            bool handoff=held && (_surface.Visible || _fallback.Visible);
            _latest=null; _identity=null; _pendingAction=null; _posted=null; _revealed=false; _covered=false;
            _preparedScene=0;
            UpdateTransitionProbeSnapshot();
            if(!retained) _settlementReceipt=null;
            if(retained) {
                _fallback.Hide(); _holdWorldInput(!complete);
                if(complete) {
                    _surface.TryPostTransitionPanel("{\"type\":\"scene_transition_complete\"}");
                    SceneCompleted?.Invoke();
                }
            } else {
                HidePresentation(handoff);
                if (_bookshelfReturn?.Active == true) _bookshelfReturn.CompleteScene();
            }
            InputLatencyProbe.Current?.SetPhase(complete ? "base_ready" : "hidden", finished: true);
            if(held) CurtainReleased?.Invoke();
            if(!BlocksOrdinaryPanelOpen) PanelAdmissionAvailable?.Invoke();
        }
        internal void HandleBookshelfMessage(string instance, JObject p)
        {
            if (_disposed || !BookshelfVisible || _bookshelfReturn.Instance != instance
                || _latest == null || !Task.Connected || p == null) return;
            if (p.Value<string>("type") == "scene_transition_action")
            {
                // Loading-error recovery retains the original transition identity.
                Task.Action(p); return;
            }
            if (p.Value<string>("type") != "scene_transition_presented" || !Task.MatchesWeb(p)) return;
            string kind = p.Value<string>("kind");
            if (kind == "covered") { if (Task.Presented(p)) { _covered = true; _bookshelfReturn.Confirm(p); } }
            else if (kind == "revealed" && _latest.Value<string>("phase") == "reveal"
                && _scenePresented(_latest.Value<long>("targetScene")) && Task.Presented(p))
            {
                // The bookshelf remains visible. AS2 still owns frames 30..36 and
                // sends hide before CompleteScene can reacquire the Web pause.
                _revealed = true;
                UpdateTransitionProbeSnapshot();
                _bookshelfReturn.Confirm(p);
            }
        }
        public void Dispose() {
            if(_disposed)return; _disposed=true;
            System.Threading.Interlocked.Exchange(ref _lastTransitionTimerTickQpc, 0L);
            _transitionActive = false;
            _transitionPhase = null;
            _transitionDiagSnapshot = TransitionDiagSnapshot.Inactive;
            _freezeProbeTransitionRegistration?.Dispose();
            _freezeProbeTransitionRegistration = null;
            FinishSettlementResume();
            RetireIntro();
            foreach(var overlay in _overlays) overlay.PresentationChanged-=OnOverlayPresented;
            _holdWorldInput(false);
            _timer.Tick-=OnTransitionTimerTick;
            _timer.Dispose(); _surface.Dispose(); _fallback.Dispose();
        }
    }

    internal sealed class SceneTransitionBackingForm : Form
    {
        private readonly SceneTransitionPresentationPolicy _policy=SceneTransitionPresentationPolicy.Interactive;
        internal SceneTransitionBackingForm(SceneTransitionPresentationPolicy policy) => _policy=policy;
        protected override bool ShowWithoutActivation => _policy.NonActivating;
        protected override CreateParams CreateParams {
            get { var value=base.CreateParams; if(_policy.NonActivating) value.ExStyle|=0x08000000; return value; }
        }
        protected override void WndProc(ref Message message) {
            if(_policy.NonActivating) {
                SceneTransitionWindowOrder.ConstrainBackgroundShow(ref message,this,Owner);
                if(message.Msg==0x0021) { message.Result=new IntPtr(4); return; }
            }
            base.WndProc(ref message);
        }
    }
}
