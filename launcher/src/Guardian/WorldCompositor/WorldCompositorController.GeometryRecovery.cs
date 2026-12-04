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
    private bool _recoveryCover, _revealedWorld, _expiredWhileInactive, _retryingGeometry;
    private RenderSelection _latestRenderSelection;
    private Action<Size> _latestRenderCompletion;
    private bool _hasPendingRenderSelection;
    private CaptureRecoveryPause _capturePause;
    private GuardianForm RecoveryHost => _owner as GuardianForm;
    internal bool OwnsFlashLayout => RecoveryHost!=null && _native!=null && !_disposed && !_faulted;
    internal void ConfigureCaptureRecoveryPause(CaptureRecoveryPause pause) => _capturePause=pause;

    internal object PauseDiagnostics() => new {
        monotonicMs=NowMs(), scene=_frame?.Scene, waitReason=_waitReason.ToString(),
        passiveKeyboardReady=PassiveKeyboardReady, transitionHeld=_transitionInputHeld,
        presentedScene=_presentedView?.Scene, presentedGeneration=_presentedView?.Generation,
        presentedExtent=_presentedView?.Extent, capture=_capturePause?.Diagnostics()
    };

    private bool DeadlineElapsed(double now) => !double.IsNaN(_geometryWaitStartedMs)
        && now-_geometryWaitStartedMs>=CaptureRecoveryTimeoutMs;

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
            if(!double.IsNaN(_geometryWaitStartedMs)) CheckGeometryRecoveryTimeout(now);
            return false;
        }
        if(_preparedLayoutRevision==_layoutRevision) return true;
        _preparedLayoutRevision=_layoutRevision;
        if(_appliedHeight<=0) _appliedHeight=_targetHeight;
        if(_appliedHeight>0) _setRenderHeight(_appliedHeight);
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
        _retryingGeometry=true;
        _faulted=false;
        _timer.Start();
    }

    private void SetRecoveryCover(bool enabled,Rectangle bounds)
    {
        if(_compositionScene==null || _surface==null || _surface.IsDisposed || bounds.Width<=0 || bounds.Height<=0) return;
        if(enabled && _surface.Bounds!=bounds) _surface.Bounds=bounds;
        if(enabled==_recoveryCover && (!enabled || _coverSize==bounds.Size)) return;
        _compositionScene.Presentation(enabled,false,bounds.Width,bounds.Height);
        _recoveryCover=enabled;
        _coverSize=bounds.Size;
        if(enabled && !_surface.Visible && CanShow()) {
            _surface.Show();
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
        _captureRepaint?.Cancel();
        ++_layoutRevision;
        _presentedView=null;
        _geometryChangedAtMs=NowMs();
        _layoutStableAt=_geometryChangedAtMs+120;
        _schedulingAllowed=false;
        if(_native==null || !_active || _surface==null) return;
        if(!CanShow()) {
            _revealedWorld=false;
            _surface.Hide();
            RefreshHudPresentations();
            return;
        }
        if(RecoveryHost.NativeMoveSizeActive && double.IsNaN(_geometryWaitStartedMs)) {
            SetWaitReason(CaptureWaitReason.GeometryInvalid);
            if(!_viewportHeld) { _native.HoldViewport(); _viewportHeld=true; }
        } else BeginCaptureWait(CaptureWaitReason.GeometryInvalid,true);
        SetRecoveryCover(true,output);
        RefreshHudPresentations();
    }
}
