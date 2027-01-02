using System;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using Microsoft.Web.WebView2.Core;

// One candidate-only producer. All operations run on the projector's WebView STA.
internal sealed class GpuFramePublisher : IDisposable
{
    [StructLayout(LayoutKind.Sequential)]
    private struct Stats
    {
        internal ulong Adapter, Received, Published, Dropped, Replaced, Pts;
        internal int Epoch;
        internal uint Width, Height, Format;
        internal int Fault;
        internal uint Stage;
    }

    [UnmanagedFunctionPointer(CallingConvention.Cdecl, CharSet = CharSet.Unicode)]
    private delegate int Start(IntPtr environment, [MarshalAs(UnmanagedType.LPWStr)] string id,
        uint parent, out IntPtr publisher, out Stats info);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    private delegate void Read(IntPtr publisher, out Stats info);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    private delegate void Stop(IntPtr publisher);

    // Same session-specific page as GpuFrameIpc.h. The fixed header is
    // read-only; the extra startup slot is disjoint from all three frame slots.
    // The host reads it after the application's existing socket handshake.
    internal static void PublishRootIdentity(string id,IntPtr window,int parent)
    {
        if(!Guid.TryParseExact(id,"N",out _) || window==IntPtr.Zero)throw new InvalidDataException("Root identity");
        using var map=System.IO.MemoryMappedFiles.MemoryMappedFile.OpenExisting(@"Local\CF7GpuWorld1_"+id);
        using var view=map.CreateViewAccessor(0,136);
        if(view.ReadUInt32(0)!=0x37475055u || view.ReadInt32(4)!=Environment.ProcessId ||
           view.ReadInt32(8)!=parent || view.ReadInt64(128)!=0)
            throw new InvalidDataException("Unexpected publisher identity");
        view.Write(128,window.ToInt64());
        System.Threading.Thread.MemoryBarrier();
    }

    private readonly Read read;
    private readonly Stop stop;
    private readonly Action<string> log;
    private IntPtr publisher;
    private int epoch;
    private long nextSample;

    internal GpuFramePublisher(CoreWebView2Environment environment, ProjectorSession session, string id, Action<string> log)
    {
        this.log = log;
        // The stable managed SDK does not expose the experimental interface.
        // Pin the one known wrapper layout and QI the actual COM environment,
        // never a CCW for the managed wrapper or a second browser environment.
        var type = typeof(CoreWebView2Environment);
        if (type.Assembly.GetName().Version != new Version(1, 0, 3856, 49) ||
            type.GetField("_rawNative", BindingFlags.NonPublic | BindingFlags.Instance)?.GetValue(environment)
                is not object raw || !Marshal.IsComObject(raw) || Marshal.SizeOf<Stats>() != 72)
            throw new NotSupportedException("GPU frame publisher cannot bind the locked WebView2 SDK.");
        var parent = session.Parent;
        if (parent.HasExited || parent.MainModule?.FileName is not string exe ||
            Path.GetDirectoryName(exe) is not string folder || !Path.IsPathFullyQualified(folder))
            throw new InvalidOperationException("GPU frame publisher has no current Core.");
        // ProjectorSession verifies the launch directory and parent. Keep one
        // module reference until process exit, including any late COM releases.
        var native = NativeLibrary.Load(Path.Combine(folder, "FlashCompositorNative.dll"));
        T Export<T>(string suffix) where T : Delegate =>
            Marshal.GetDelegateForFunctionPointer<T>(NativeLibrary.GetExport(native, "Cf7GpuWorld" + suffix));
        var start = Export<Start>("Open");
        read = Export<Read>("Read");
        stop = Export<Stop>("Close");

        var unknown = Marshal.GetIUnknownForObject(raw);
        try
        {
            var hr = start(unknown, id, (uint)parent.Id, out publisher, out var info);
            if (hr < 0 || publisher == IntPtr.Zero)
                throw new InvalidOperationException($"GPU frame publisher startup failed stage={info.Stage} hr=0x{hr:X8}");
            log($"event=dev_gpu_world state=registered adapter={info.Adapter} stream=cf7world");
        }
        finally { Marshal.Release(unknown); }
    }

    internal bool Check(long now)
    {
        if (publisher == IntPtr.Zero) return false;
        read(publisher, out var info);
        if (info.Epoch != epoch || info.Fault != 0 || now >= nextSample)
        {
            epoch = info.Epoch;
            nextSample = now + 5000;
            Report(info.Fault != 0 ? "fault" : "sample", info);
        }
        return info.Fault == 0;
    }

    private void Report(string state, Stats info) =>
        log($"event=dev_gpu_world state={state} stage={info.Stage} hr=0x{info.Fault:X8} adapter={info.Adapter} " +
            $"epoch={info.Epoch} size={info.Width}x{info.Height} format={info.Format} received={info.Received} " +
            $"published={info.Published} dropped={info.Dropped} replaced={info.Replaced} pts={info.Pts}");

    public void Dispose()
    {
        var handle = publisher;
        if (handle == IntPtr.Zero) return;
        publisher = IntPtr.Zero;
        try
        {
            read(handle, out var info);
            Report("retired", info);
        }
        finally { stop(handle); }
    }
}
