using System;
using System.Text.RegularExpressions;
using System.Threading;

// One explicit, mutually exclusive post-sample signal on an isolated game slot.
// No window, polling process, user preference, external port, or world pixels.
internal static class TrialSignal
{
    internal static EventWaitHandle? Arm(bool compare, string source, Action<string> log, out bool marker)
    {
        static string? Env(string key) => Environment.GetEnvironmentVariable("CF7_DEV_" + key);
        marker = Env("MARKER") == "1";
        bool gpu = Env("GPU_TIMING") == "1";
        string name = marker ? "dev_world_marker" : "dev_gpu_window";
        string family = marker ? "CF7DevMarker_" : "CF7DevGpu_";
        if (!compare || marker == gpu || Env("HOT_PROFILE") == "1" || Env("MAIN_BACKEND") != ProjectorSession.Backend)
            return null;
        if (source is not ("texture-only" or "wgc" or "gpu-world") || Env("MAIN_SOURCE") != source) return null;
        if (!Regex.IsMatch(Env("TRIAL_SLOT") ?? "", @"\Acf7_agent_r4_[gw][0-9]{1,3}_[a-f0-9]{6}\z")) return null;
        try
        {
            var handle = new EventWaitHandle(false, EventResetMode.AutoReset,
                @"Local\" + family + Environment.ProcessId, out bool fresh);
            if (fresh)
            {
                log("event=" + name + " state=armed");
                return handle;
            }
            handle.Dispose();
        }
        catch (Exception) { /* Optional diagnostic must not stop startup. */ }
        log("event=" + name + " state=unavailable");
        return null;
    }
}
