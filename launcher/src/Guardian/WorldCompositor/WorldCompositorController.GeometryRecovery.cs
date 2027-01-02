using System;
using System.Drawing;
using System.Windows.Forms;

namespace CF7Launcher.Guardian.WorldCompositor;

internal sealed partial class WorldCompositorController
{
    private (Rectangle Bounds,Rectangle Output,int Dpi,FormWindowState State,FormBorderStyle Border)? _layoutFacts;
    private ulong _preparedLayoutRevision=ulong.MaxValue;
    private double _layoutStableAt;
    private Size _coverSize;
    private volatile bool _recoveryCover;
    private bool _revealedWorld, _retryingGeometry;
    private RenderSelection _latestRenderSelection;
    private Action<Size> _latestRenderCompletion;
    private bool _hasPendingRenderSelection;
    private CaptureRecoveryPause _capturePause;
    private GuardianForm RecoveryHost => _owner as GuardianForm;
    internal bool OwnsFlashLayout => RecoveryHost!=null && _native!=null && !_disposed && !_faulted;
    internal void ConfigureCaptureRecoveryPause(CaptureRecoveryPause pause) => _capturePause=pause;

    internal object PauseDiagnostics() => new {
        monotonicMs=NowMs(), scene=_frame?.Scene, waitReason=_waitReason.ToString(),
        demand=_recovery.Demand, transaction=_recovery.Revision, recoveryWaiting=_recovery.Waiting,
        recoveryElapsedMs=_recovery.Elapsed(NowMs()), recoveryFaulted=_recovery.Faulted,
        passiveKeyboardReady=PassiveKeyboardReady, transitionHeld=_transitionInputHeld,
        presentedScene=_presentedView?.Scene, presentedGeneration=_presentedView?.Generation,
        presentedExtent=_presentedView?.Extent, capture=_capturePause?.Diagnostics()
    };

    // An admitted open withdraws world presentation before the panel pump runs.
    // Keep only the existing opaque recovery visual, never a live world or input grant.
    internal Func<bool> PanelTakingOver;
    internal bool NightVisionSourceSensitive => _appliedNightVision?.Enabled == true
        || _lighting.NightVisionRequested || _frame?.NightVisionRequested == true;

    private bool SynchronizePresentationDemand()
    {
        bool demand=CanShow();
        UpdatePresentationDemand(demand, _owner.IsDisposed ? "owner_retired"
            : !_owner.Visible ? "owner_hidden" : _owner.WindowState==FormWindowState.Minimized ? "owner_minimized"
            : !_anchor.Visible ? "anchor_hidden" : "presentation_owner");
        return demand;
    }

    internal void SynchronizePresentationOwnership()
    {
        if(_disposed) return;
        if(_owner.InvokeRequired) {
            if(_owner.IsHandleCreated) _owner.BeginInvoke(new Action(SynchronizePresentationOwnership));
            return;
        }
        try { SynchronizePresentationDemand(); }
        catch(Exception error) { EnterRenderFault("presentation_owner",error); }
    }

    private void OnPresentationVisibilityChanged(object sender,EventArgs args) => SynchronizePresentationOwnership();

    internal void UpdatePresentationDemand(bool demand,string reason)
    {
        double elapsed=_recovery.Elapsed(NowMs());
        if(!_recovery.SetDemand(demand)) return;
        PublishWorldProbeSnapshot();
        _captureRepaint?.Cancel();
        InvalidatePresentedView();
        _schedulingAllowed=false;
        if(!demand) {
            ResetUiTickAnchor();
            _hudOfferStartedMs=0;
            _streamStalledAt=0;
            RetireDevRaster();
            // Retire timing only. Existing capture pause and business leases stay
            // owned until a verified new presentation or their own exact teardown.
            _pendingGeneration=0;
            _freshItemRequested=false;
            _wakeCommittedSource=false;
            bool coverPanel = _active && _surface?.IsPresented == true && _compositionScene != null
                && !_owner.IsDisposed && _owner.Visible && _owner.WindowState != FormWindowState.Minimized
                && _anchor.Visible && PanelTakingOver?.Invoke() == true;
            SetCaptureActive(false, coverPanel);
        } else if(_native!=null || CaptureInputBlocked) {
            BeginCaptureWait(PendingPresentationReason(),true);
        }
        PublishWorldProbeSnapshot();
        LogManager.Log("event=world_compositor_demand phase="+(demand ? "requested" : "retired")
            +" transaction="+_recovery.Revision+" reason="+reason+" elapsedMs="+elapsed.ToString("F1",System.Globalization.CultureInfo.InvariantCulture)
            +" waitReason="+_waitReason+" scene="+(_frame?.Scene ?? 0));
    }

    private void SetCaptureActive(bool active, bool coverPanel = false)
    {
        if (!active) _devHudLink?.Hide();
        if(active==_active) return;
        if(!active) {
            _captureRepaint?.Cancel();
            lock(_weatherCameraLock) _worldShake.ResetCapture();
            if (coverPanel) {
                SetRecoveryCover(true, _surface.OutputBounds);
                // The window remains visible, so OnVisibleChanged cannot do this for us.
                _surface.CancelPointer("hidden");
            }
        } else if (_recoveryCover && NightVisionSourceSensitive && _frame?.Ready == true
            && !_lighting.Pending && !_lighting.WaitingForCapture && _lighting.ReadyScene == _frame.Scene) {
            // A helmet may have been equipped/removed while capture was stopped.
            // Install its grade before the first fresh presentation can lift the cover.
            ApplyWorldCamera();
        }
        _native?.Active(active);
        _active=active;
        UpdateActiveCompositorTracking(active);
        ResetUiTickAnchor();
        _requiredFrameMs=NowMs();
        InvalidatePresentedView();
        if(active) BeginCaptureWait(CaptureWaitReason.Initial,true);
        else {
            _revealedWorld=false;
            if (!coverPanel || !_recoveryCover) _surface?.HideOutput();
            RefreshHudPresentations();
        }
    }

    private void InvalidateRecoveryReceipt()
    {
        _recovery.Invalidate();
        _captureRepaint?.Cancel();
    }

    private void HoldRecoveryPause()
    {
        if(RecoveryHost!=null && _active && KeyboardBlockRequested
            && _waitReason!=CaptureWaitReason.ScenePresentation && _frame?.Ready==true)
            _capturePause?.Hold(_frame.Scene,_flash,_sourceWindows?.EmbedEpoch ?? 0,NowMs());
    }

    private bool PrepareRecoveryLayout()
    {
        if(RecoveryHost==null) return true;
        double now=NowMs();
        if(RecoveryHost.NativeMoveSizeActive || now<_layoutStableAt) {
            CheckGeometryRecoveryTimeout(now);
            return false;
        }
        if(_preparedLayoutRevision==_layoutRevision) return true;
        _preparedLayoutRevision=_layoutRevision;
        if(CF7Launcher.Config.DevSwfBackend.InternalDrs) {
            // The HWND always follows the panel. A raster budget is not an input viewport.
            _setRenderHeight(0);
            if(GpuRoot) {
                // A viewport change needs an explicit ordered redraw even at
                // the same render budget. No HWND resize reaches the producer.
                RetireDevRaster();
                _appliedHeight=-1;
            }
        } else {
            if(_appliedHeight<=0) _appliedHeight=_targetHeight;
            if(_appliedHeight>0) _setRenderHeight(_appliedHeight);
        }
        // A queued frame from before the root move or source resize cannot
        // cover the new layout or restore input, even at the same extent.
        _paintFenceMs=Math.Max(_paintFenceMs,NowMs());
        return true;
    }

    private void DrainRenderSelection()
    {
        if(!_hasPendingRenderSelection || CaptureInputBlocked || _renderCompletion!=null || _transitionInputHeld) return;
        _hasPendingRenderSelection=false;
        var completed=_latestRenderCompletion;
        _latestRenderCompletion=null;
        SetRenderSelection(_latestRenderSelection,completed);
    }

    private void RetryGeometryRecovery()
    {
        if(_disposed || !_faulted || RecoveryHost==null || _getFlash()==IntPtr.Zero) return;
        _recovery.Retry();
        PublishWorldProbeSnapshot();
        _retryingGeometry=true;
        _timer.Start();
    }

    private void UpdateRecoveryCoverState(bool enabled)
    {
        bool wasVisible = _recoveryCover;
        _recoveryCover = enabled;
        if (enabled)
        {
            if (!wasVisible)
                System.Threading.Interlocked.Exchange(ref _recoveryCoverShownQpc, ReadProbeQpc());
        }
        else
        {
            System.Threading.Interlocked.Exchange(ref _recoveryCoverShownQpc, 0L);
        }
        PublishWorldProbeSnapshot();
    }

    private void SetRecoveryCover(bool enabled,Rectangle bounds)
    {
        if (enabled) _devHudLink?.Hide();
        if(_compositionScene==null || _surface==null || _surface.IsDisposed || bounds.Width<=0 || bounds.Height<=0) return;
        if(enabled && _surface.OutputBounds!=bounds) _surface.OutputBounds=bounds;
        if(enabled==_recoveryCover && (!enabled || _coverSize==bounds.Size)) return;
        _compositionScene.Presentation(enabled,false,bounds.Width,bounds.Height);
        UpdateRecoveryCoverState(enabled);
        LogManager.Log("event=world_recovery_cover visible=" + enabled + " transaction=" + _recovery.Revision);
        _coverSize=bounds.Size;
        if(enabled && !_surface.IsPresented && CanShow()) {
            _surface.PresentOutput();
            PlaceBelowHud();
        }
    }

    private void OnRecoveryLayoutChanged()
    {
        if(_disposed || _anchor.IsDisposed) return;
        var output=_anchor.RectangleToScreen(_anchor.ClientRectangle);
        var facts=(_owner.Bounds,output,_owner.DeviceDpi,_owner.WindowState,_owner.FormBorderStyle);
        if(_layoutFacts==facts) return;
        _layoutFacts=facts;
        InvalidateRecoveryReceipt();
        ++_layoutRevision;
        _presentedView=null;
        _geometryChangedAtMs=NowMs();
        _layoutStableAt=_geometryChangedAtMs+120;
        _schedulingAllowed=false;
        if(!SynchronizePresentationDemand() || _native==null || !_active || _surface==null) return;
        BeginCaptureWait(CaptureWaitReason.GeometryInvalid,true);
        SetRecoveryCover(true,output);
        RefreshHudPresentations();
    }
}
