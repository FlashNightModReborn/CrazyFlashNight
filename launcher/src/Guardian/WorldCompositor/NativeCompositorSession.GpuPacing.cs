using System;
using System.Runtime.InteropServices;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Guardian.WorldCompositor;

// CPU timestamps for the explicit development-only schedule comparison.
// Keep all JSON generation off the UI thread. Sampling must never wake the
// compositor, perform GPU readback, or consume its windowed gap counters.
internal sealed partial class NativeCompositorSession
{
    [StructLayout(LayoutKind.Sequential,Pack=8)]
    private struct RootSample
    {
        internal ulong Sequence, Serial, Pts, Flags, Received, Discarded, Wakes, Idle;
        internal double PresentQpc, FreshInterval, Gate, AcquireCopy, Submit, Present, ReceiveAge, TotalAge;
        internal readonly JArray Payload() => new JArray(Sequence, Serial, Pts, Flags, Received, Discarded, Wakes, Idle,
            Math.Round(PresentQpc,4), Math.Round(FreshInterval,4), Math.Round(Gate,4), Math.Round(AcquireCopy,4),
            Math.Round(Submit,4), Math.Round(Present,4), Math.Round(ReceiveAge,4), Math.Round(TotalAge,4));
    }
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    private unsafe delegate int ReadRootSamples(IntPtr session,ulong after,RootSample* rows,int count,int stride);
    private ReadRootSamples _readRootSamples;
    private ulong _lastRootSample;
    private bool _checkRootStats=true;
    private string _rootMode;

    internal unsafe void EmitRootPacing(long scene)
    {
        if(_session==IntPtr.Zero)return;
        if(_checkRootStats) {
            _checkRootStats=false;
            _rootMode=Environment.GetEnvironmentVariable("CF7_DEV_GPU_PACING");
            if(Environment.GetEnvironmentVariable("CF7_DEV_GPU_ROOT_STATS")!="1" ||
                _rootMode is not ("arrival" or "baseline"))return;
            if(sizeof(RootSample)!=128)throw new InvalidOperationException("Root diagnostic ABI mismatch");
            _readRootSamples=TryExport<ReadRootSamples>("ProbeReadGpuPacingV1");
            if(_readRootSamples==null) LogManager.Log("event=gpu_pacing status=missing");
        }
        if(_readRootSamples==null)return;
        // A slow UI may need more than one poll to catch up. Missing rows
        // (including ring overrun) stay explicit instead of implying zero.
        const int limit=128;
        RootSample* scratch=stackalloc RootSample[limit];
        int count=_readRootSamples(_session,_lastRootSample,scratch,limit,sizeof(RootSample));
        if(count==0)return;
        if(count<0 || count>limit || scratch[0].Sequence<=_lastRootSample) {
            LogManager.Log("event=gpu_pacing status=invalid");
            _readRootSamples=null;
            return;
        }
        var rows=new ReadOnlySpan<RootSample>(scratch,count).ToArray();
        ulong missed=rows[0].Sequence-_lastRootSample-1;
        _lastRootSample=rows[count-1].Sequence;
        string mode=_rootMode;
        LogManager.EnqueuePerfEvent("gpu_pacing",1,()=>{
            var records=new JArray();
            foreach(var row in rows) records.Add(row.Payload());
            return new JObject { ["scene"]=scene,["mode"]=mode,["missed"]=missed,["samples"]=records };
        });
    }
}
