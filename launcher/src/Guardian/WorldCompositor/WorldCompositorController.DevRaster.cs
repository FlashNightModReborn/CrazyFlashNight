using System;
using System.Drawing;
using System.Globalization;
using System.Threading;
using System.Threading.Tasks;

namespace CF7Launcher.Guardian.WorldCompositor;

internal sealed partial class WorldCompositorController
{
    // A private player repaint changes rasterization only. Keep the old, valid
    // viewport while it runs. No renderer callback may grant input or lift a
    // recovery lease. Geometry changes still use the normal recovery protocol.
    private sealed record DevRasterPaint(NativePointerBridge Bridge, int Height, RenderPresentationRequest Request,
        ulong Layout, Size Client, double Started, double Deadline, CancellationTokenSource Stop, Task<double> Receipt);
    private DevRasterPaint _devRaster;

    private void RetireDevRaster()
    {
        var pending=_devRaster;
        if(pending==null)return;
        _devRaster=null;
        pending.Stop.Cancel();
        pending.Stop.Dispose();
        // Retirement can race an ACK or pipe failure; never count it as a new paint.
        if(!pending.Receipt.IsCompletedSuccessfully)
            _=pending.Receipt.ContinueWith(t=>{ _=t.Exception; },CancellationToken.None,
                TaskContinuationOptions.OnlyOnFaulted | TaskContinuationOptions.ExecuteSynchronously,TaskScheduler.Default);
    }

    private void PumpDevRaster()
    {
        if(_devRaster is {} pending) {
            if(pending.Layout!=_layoutRevision || pending.Client!=_surface.OutputSize
                || !ReferenceEquals(pending.Bridge,_pointerBridge) || pending.Height!=_targetHeight
                || !ReferenceEquals(pending.Request,_renderCompletion)) RetireDevRaster();
            else {
                if(pending.Receipt.IsCompleted) pending.Receipt.GetAwaiter().GetResult();
                if(NowMs()>=pending.Deadline) throw new TimeoutException("未收到内部画质目标的有效呈现帧");
                return;
            }
        }
        bool first=_appliedHeight<0;
        if(!first && _targetHeight==_appliedHeight && _renderCompletion==null) return;
        if(_surface.OutputSize.IsEmpty || _inputClosed || _surface.InputRenewing || _surface.IsDragging || _pointerBridge==null) return;
        if(!first && (_transitionInputHeld || CaptureInputBlocked || _frame?.Ready!=true
            || _lighting.WaitingForCapture || _lighting.ReadyScene!=_frame.Scene)) return;
        // AS2's matching command and quality were acknowledged before the
        // schedule reached us. Apply native effects before fencing the repaint.
        if(!first) {
            ApplyImageOptions();
            ApplyWeatherCamera(true);
            ApplyWeather(true);
        }
        if (Config.DevSwfBackend.UsesPlayerGeometry) _native.SetDevRenderHeight(_targetHeight);
        double started=NowMs(), deadline=started+10000;
        var stop=new CancellationTokenSource();
        var receipt=_pointerBridge.RepaintDevTextureAsync(_targetHeight,started,deadline,stop.Token,_requestedSamples);
        _devRaster=new(_pointerBridge,_targetHeight,_renderCompletion,_layoutRevision,_surface.OutputSize,started,deadline,stop,receipt);
        LogManager.Log("event=dev_raster_request height="+_targetHeight+" quality="+_imageQuality+" first="+first);
    }

    internal static bool MatchesDevRaster(Size client,int height,double after,double captured,
        (int Width,int Height,double FrameQpcMs) present)
    {
        if(client.Width<=0 || client.Height<=0 || height is <1 or >4096 || present.Width<=0 || present.Height<=0
            || !double.IsFinite(after) || after<=0 || !double.IsFinite(captured)
            || !double.IsFinite(present.FrameQpcMs) || present.FrameQpcMs<after || captured!=present.FrameQpcMs)
            return false;
        // The canvas contains only the stage. Bars are restored in the native
        // blit. WebView2 may round the physical client by a pixel at high DPI.
        double scale=Math.Min(client.Width/1024d,client.Height/576d)*Math.Min(1d,(double)height/client.Height);
        return present.Height<=height+1 && Math.Abs(1024*scale-present.Width)<=3
            && Math.Abs(576*scale-present.Height)<=3;
    }

    // WGC captures the whole window (including chrome). The drawing buffer
    // is checked in the player before its ordered repaint ACK, not read from
    // WGC's outer extent. Require a newer source timestamp on the same client
    // and mapping. A repeated Present of the previous frame cannot qualify.
    internal static Size WgcRasterAfterPaint(Size client,int height,double painted,double captured)
    {
        if(client.Width<1 || client.Height<1 || height is <1 or >4096 || painted<=0 ||
           !double.IsFinite(painted) || !double.IsFinite(captured) || captured<=painted) return Size.Empty;
        double scale=Math.Min(client.Width/1024d,client.Height/576d)*Math.Min(1d,(double)height/client.Height);
        return new Size((int)Math.Floor(1024*scale+0.5),(int)Math.Floor(576*scale+0.5));
    }

    private void ObserveDevRaster(NativeCompositorSession.CaptureStatus capture)
    {
        var pending=_devRaster;
        if(pending==null || !pending.Receipt.IsCompletedSuccessfully || pending.Height!=_targetHeight
            || !ReferenceEquals(pending.Request,_renderCompletion) || !ReferenceEquals(pending.Bridge,_pointerBridge))return;
        double painted=pending.Receipt.Result;
        if (pending.Layout!=_layoutRevision || pending.Client!=_surface.OutputSize) return;
        Size pixels;
        if (Config.DevSwfBackend.UsesPlayerGeometry) {
            var present=_native.ReadDevPresentedSize();
            if(!MatchesDevRaster(new Size(capture.Width,capture.Height),pending.Height,painted,
                capture.PresentedFrameQpcMs,present))return;
            if(GpuRoot && !_native.RootPresented(capture.PresentedMapping,pending.Bridge.RootPaintPts))return;
            pixels=new Size(present.Width,present.Height);
        } else {
            if(!GetClientRect(_flash,out Rect rect) ||
               pending.Client!=new Size(rect.Right,rect.Bottom)) return;
            pixels=WgcRasterAfterPaint(pending.Client,pending.Height,painted,capture.PresentedFrameQpcMs);
            if(pixels.IsEmpty) return;
        }
        double now=NowMs();
        if(now>=pending.Deadline)throw new TimeoutException("内部画质呈现回执已过期");
        RetireDevRaster();
        _appliedHeight=pending.Height;
        LogManager.Log(string.Format(CultureInfo.InvariantCulture,
            "event=dev_raster_presented height={0} buffer={1}x{2} client={3}x{4} ackMs={5:F1} elapsedMs={6:F1}",
            _appliedHeight,pixels.Width,pixels.Height,pending.Client.Width,pending.Client.Height,painted-pending.Started,now-pending.Started));
        if(pending.Request!=null && RecordRenderPaint(pending.Request,painted))
            CompleteRenderSelection(pending.Request,capture.PresentedFrameQpcMs,pixels);
    }
}
