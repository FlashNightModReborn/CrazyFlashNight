#nullable enable
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

// Developer visual-only trial. Owns one DComp target on the existing projector
// HWND. The controller supplies world pixels on layer 0, never mouse ownership.
internal sealed class VisualScene : IDisposable
{
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)] delegate int Abi();
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)] delegate IntPtr Create(IntPtr window);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)] delegate IntPtr Visual(IntPtr scene, int layer);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)] delegate int SceneAction(IntPtr scene);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)] delegate int Upload(IntPtr scene, [In] uint[] pixels,
        int width, int height, int stride, int x, int y);

    readonly Form form;
    readonly int owner = Environment.CurrentManagedThreadId;
    readonly IntPtr hwnd;
    readonly Visual acquire;
    readonly SceneAction commit, destroy;
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)] delegate int BindSurface(IntPtr scene, IntPtr surface);
    BindSurface? bindHud;
    readonly Upload? upload;
    IntPtr module, scene;
    CoreWebView2CompositionController? controller;
    object? world;
    bool opening, disposed;

    const int Width = 48, Height = 6;
    readonly Timer? timer;
    readonly uint[]? bar;
    long start, lastSlot = -1, frames, skipped;
    int heartbeatError;
    internal string HeartbeatSummary =>
        $"event=dev_visual_heartbeat enabled={timer != null} frames={frames} skipped={skipped} bytes={frames * Width * Height * 4} elapsedMs={(start == 0 ? 0L : (long)Stopwatch.GetElapsedTime(start).TotalMilliseconds)} error=0x{heartbeatError:X8}";

    internal VisualScene(Form form, string modulePath)
    {
        if (form.IsDisposed || form.InvokeRequired || !form.IsHandleCreated)
            throw new InvalidOperationException("A live projector UI window is required.");
        if (!Path.IsPathFullyQualified(modulePath) ||
            !string.Equals(Path.GetFileName(modulePath), "FlashCompositorNative.dll", StringComparison.OrdinalIgnoreCase))
            throw new ArgumentException("Expected an absolute candidate compositor module path.", nameof(modulePath));
        this.form = form;
        hwnd = form.Handle;
        module = NativeLibrary.Load(Path.GetFullPath(modulePath));
        try
        {
            if (Export<Abi>("AbiVersion")() != 1)
                throw new InvalidOperationException("Unexpected composition ABI.");
            acquire = Export<Visual>("Visual");
            commit = Export<SceneAction>("Commit");
            destroy = Export<SceneAction>("Destroy");
            if (Environment.GetEnvironmentVariable("CF7_DEV_VISUAL_HEARTBEAT") == "1")
            {
                upload = Export<Upload>("UploadHud");
                bar = new uint[Width * Height];
                timer = new Timer { Interval = 8 };
                timer.Tick += Heartbeat;
            }
            scene = Export<Create>("Create")(hwnd);
            if (scene == IntPtr.Zero) throw new InvalidOperationException("Cannot create projector visual scene.");
        }
        catch
        {
            timer?.Dispose();
            NativeLibrary.Free(module);
            throw;
        }
        form.HandleDestroyed += HandleDestroyed;
    }

    T Export<T>(string suffix) where T : Delegate =>
        Marshal.GetDelegateForFunctionPointer<T>(NativeLibrary.GetExport(module, "CompositionScene" + suffix));

    void VerifyThread()
    {
        if (Environment.CurrentManagedThreadId != owner)
            throw new InvalidOperationException("Projector visuals must run on the creating thread.");
    }

    internal async Task<CoreWebView2> OpenAsync(CoreWebView2Environment env)
    {
        VerifyThread();
        ObjectDisposedException.ThrowIf(disposed, this);
        if (opening) throw new InvalidOperationException("Controller already requested.");
        opening = true;
        try
        {
            var next = await env.CreateCoreWebView2CompositionControllerAsync(hwnd);
            if (disposed || !form.IsHandleCreated || form.Handle != hwnd)
            {
                next.Close();
                throw new ObjectDisposedException(nameof(VisualScene));
            }
            controller = next;
            next.IsVisible = false;
            next.DefaultBackgroundColor = Color.Black;
            next.BoundsMode = CoreWebView2BoundsMode.UseRawPixels;
            next.ShouldDetectMonitorScaleChanges = false;
            var ptr = acquire(scene, 0);
            if (ptr == IntPtr.Zero) throw new InvalidOperationException("Missing world layer.");
            try { world = Marshal.GetObjectForIUnknown(ptr); }
            finally { Marshal.Release(ptr); }
            next.RootVisualTarget = world;
            form.ClientSizeChanged += Layout;
            form.LocationChanged += Layout;
            form.DpiChanged += Layout;
            form.DpiChangedAfterParent += Layout;
            Layout(null, EventArgs.Empty);
            if (timer != null)
            {
                start = Stopwatch.GetTimestamp();
                timer.Start();
            }
            return next.CoreWebView2;
        }
        catch
        {
            Dispose();
            throw;
        }
    }

    void Layout(object? sender, EventArgs e)
    {
        if (disposed || controller == null) return;
        // PerMonitorV2 ClientRectangle is already in physical pixels. The
        // composition target clips to this HWND; the page fits its 16:9 stage.
        var bounds = form.ClientRectangle;
        bool drawable = bounds.Width > 0 && bounds.Height > 0 && form.WindowState != FormWindowState.Minimized;
        if (drawable)
        {
            controller.RasterizationScale = form.DeviceDpi / 96d;
            controller.Bounds = bounds;
            controller.NotifyParentWindowPositionChanged();
        }
        controller.IsVisible = drawable;
        Marshal.ThrowExceptionForHR(commit(scene));
    }

    internal void BindHud(IntPtr surface)
    {
        VerifyThread();
        ObjectDisposedException.ThrowIf(disposed, this);
        bindHud ??= Export<BindSurface>("BindDevHud");
        Marshal.ThrowExceptionForHR(bindHud(scene, surface));
    }

    void Heartbeat(object? sender, EventArgs e)
    {
        if (disposed || bar == null || upload == null || controller == null || !controller.IsVisible) return;
        // One upload per elapsed 60 Hz slot at most. A delayed UI thread skips
        // slots rather than replaying a burst. No browser paint or world wake.
        long slot = (long)(Stopwatch.GetElapsedTime(start).TotalSeconds * 60);
        if (slot <= lastSlot) return;
        skipped += slot - lastSlot - 1;
        lastSlot = slot;
        Array.Fill(bar, 0x88071116u);
        int x = 2 + Math.Abs((int)(slot % 80) - 40);
        for (int y = 1; y < Height - 1; y++)
            Array.Fill(bar, 0xff8ef9ffu, y * Width + x, 4);
        int hr = upload(scene, bar, Width, Height, Width * 4, 8, 8);
        if (hr < 0)
        {
            heartbeatError = hr;
            timer!.Stop();
        }
        else frames++;
    }

    void HandleDestroyed(object? sender, EventArgs e) => Dispose();

    public void Dispose()
    {
        VerifyThread();
        if (disposed) return;
        disposed = true;
        form.HandleDestroyed -= HandleDestroyed;
        form.ClientSizeChanged -= Layout;
        form.LocationChanged -= Layout;
        form.DpiChanged -= Layout;
        form.DpiChangedAfterParent -= Layout;
        timer?.Dispose();
        try
        {
            if (controller != null)
            {
                try { controller.RootVisualTarget = null; }
                finally { controller.Close(); }
            }
        }
        finally
        {
            controller = null;
            if (world != null && Marshal.IsComObject(world)) Marshal.ReleaseComObject(world);
            world = null;
            // Keep the module loaded in the event of failed native retirement.
            Marshal.ThrowExceptionForHR(destroy(scene));
            scene = IntPtr.Zero;
            NativeLibrary.Free(module);
            module = IntPtr.Zero;
        }
    }
}
