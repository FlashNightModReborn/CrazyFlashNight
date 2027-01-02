using System;
using System.Threading;
using System.Windows.Forms;
using CF7Launcher.Guardian;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Config;

// One decision per process. No live device migration during play or settings changes.
internal static class GraphicsLaunch
{
    private const string DxgiKey = "CF7_CORE_DXGI_PREFERENCE";
    private static Mutex _lease;
    private static string _root;
    private static bool _interactive;
    internal static bool Safe { get; private set; }
    internal static string ConfigDefault { get; private set; } = "off";
    internal static string Mode { get; private set; } = "off";
    internal static string Status { get; private set; } = "跟随系统";

    internal static bool Valid(string value) => value is "off" or "auto" or "on" or "eco";

    internal static string Resolve(bool safe, string oneShot, string saved, string fallback)
        => safe ? "off" : Valid(oneShot) ? oneShot : Valid(saved) ? saved : Valid(fallback) ? fallback : "off";

    internal static void ReadSafeStart(bool ordinary)
    {
        // Never import the private DXGI hint from a parent process.
        Environment.SetEnvironmentVariable(DxgiKey, null);
        Safe = ordinary && (Environment.GetEnvironmentVariable("CF7_GRAPHICS_SAFE") == "1"
            || (Control.ModifierKeys & Keys.Shift) != 0);
        Environment.SetEnvironmentVariable("CF7_GRAPHICS_SAFE", null);
    }

    internal static void Start(string root, AppConfig config, UserPrefs prefs, bool interactive)
    {
        _interactive = interactive;
        ConfigDefault = config.GpuDefault;
        Mode = Resolve(Safe, config.GpuOverride, interactive ? prefs.GpuPreference : null, ConfigDefault);
        try
        {
            // Keep one owner across simultaneous checkouts. A process crash closes
            // the handle, leaving the existing manifest for the next launch.
            var handle = new Mutex(false, @"Local\CF7Launcher.GpuPreference.v1", out bool created);
            if (!created)
            {
                handle.Dispose();
                Status = "另一个实例正在管理显卡，沿用现状";
                return;
            }
            _root = root;
            _lease = handle;
            AppDomain.CurrentDomain.ProcessExit += (_, _) => Stop();
            int preference = GpuPreferenceManager.ApplyForSession(root, Mode, out string status);
            if (preference != 0) Environment.SetEnvironmentVariable(DxgiKey, preference == 1 ? "1" : "2");
            Status = Safe ? "安全启动，本次跟随系统" :
                (config.GpuOverride != null ? "启动覆盖 · " : "") + status;
        }
        catch (Exception ex)
        {
            Status = "显卡申请异常，跟随系统";
            LogManager.Log("[Graphics] " + ex.Message);
            Stop();
        }
        finally
        {
            LogManager.Log($"[Graphics] mode={Mode} safe={Safe} status={Status}");
        }
    }

    internal static void Stop()
    {
        using var handle = Interlocked.Exchange(ref _lease, null);
        if (handle == null) return;
        try { GpuPreferenceManager.Revert(_root); }
        catch (Exception e) { LogManager.Log("[Graphics] cleanup pending: " + e.Message); }
    }

    internal static void UpdateMonitor(bool enabled)
        => CF7Launcher.Guardian.DisplayMonitor.SetEnabled(_interactive && enabled && !Safe);

    internal static JObject Snapshot()
    {
        JObject o = CF7Launcher.Guardian.DisplayMonitor.Snapshot();
        o["mode"] = Mode;
        o["safe"] = Safe;
        o["status"] = Status;
        o["source"] = !DevSwfBackend.Enabled ? "Flash Player" :
            DevSwfBackend.GpuWorld ? "178 GPU 直送（实验）" :
            DevSwfBackend.DirectVisual ? "DComp 直显" : "178 窗口捕获";
        o["player"] = DevSwfBackend.Enabled ? CF7Launcher.Guardian.ProcessManager.ReadPlayerRenderer() : null;
        if (DevSwfBackend.Enabled) ProcessManager.ReadRasterReceipt(o);
        using var core = System.Diagnostics.Process.GetCurrentProcess();
        o["workingSetMiB"] = Math.Round(core.WorkingSet64 / 1048576d, 1);
        return o;
    }
}
