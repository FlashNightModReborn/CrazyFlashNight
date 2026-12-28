using System;
using System.IO;
using System.Text;
using CF7Launcher.Bus;
using CF7Launcher.Guardian;
using CF7Launcher.Save;

namespace CF7Launcher.Config;

// The guardian singleton serializes Git launches. Use one small non-roaming
// record per checkout, independent of the player, SOL, slot and candidate ID.
internal sealed class DevBackendPreference
{
    private readonly string _path;
    private bool _pending;
    internal string Selected { get; }
    internal string Notice { get; private set; }
    internal bool CanRemember { get; private set; } = true;

    internal DevBackendPreference(string root, string localAppData, string switchedTo, bool installed)
    {
        try
        {
            if (!Path.IsPathFullyQualified(localAppData)) throw new IOException("No local profile.");
            string directory = localAppData;
            foreach (string part in new[] { "CF7FlashNight", "GitRuntime" })
            {
                directory = Path.Combine(directory, part);
                if ((Directory.CreateDirectory(directory).Attributes & FileAttributes.ReparsePoint) != 0)
                    throw new IOException("Git player preferences cannot use links.");
            }
            _path = Path.Combine(directory, LegacyHttpAccessPolicy.ComputeProjectRootHash(root) + ".v1");
            var file = new FileInfo(_path);
            if (file.Exists && (file.Length > 32 || (file.Attributes & FileAttributes.ReparsePoint) != 0))
                throw new IOException("Invalid Git player preference file.");
            if (switchedTo != null)
            {
                // A validated request to return to FP20 must also win over old swf2es state.
                Selected = switchedTo;
            }
            else
            {
                string saved = file.Exists ? File.ReadAllText(_path) : "fp20";
                switch (saved)
                {
                    case "fp20": Selected = "fp20"; return;
                    case "wgc" when installed: Selected = DevSwfBackend.Mode; break;
                    case "dcomp" when installed: Selected = DevSwfBackend.VisualMode; break;
                    case "wgc" or "dcomp":
                        Notice = "播放器组件缺失，已回到 FP20";
                        Selected = "fp20";
                        break;
                    case "pending":
                        Notice = "上次未完成启动，已回到 FP20";
                        Selected = "fp20";
                        _pending = true;
                        return;
                    default:
                        Notice = "运行时偏好无效，已回到 FP20";
                        Selected = "fp20";
                        break;
                }
            }
            // Leave this marker in place until the new player actually answers.
            // If startup aborts, the next ordinary entry can always reach FP20.
            DurableFileWriter.WriteAllText(_path, "pending", Encoding.UTF8);
            _pending = true;
        }
        catch (Exception error) when (IsStorageError(error))
        {
            Selected = switchedTo ?? "fp20";
            Disable(error);
        }
    }

    internal void Observe(string state)
    {
        if (!_pending || state is not ("PrewarmHandshakeHeld" or "Ready")) return;
        _pending = false;
        string value = Selected switch
        {
            DevSwfBackend.Mode => "wgc",
            DevSwfBackend.VisualMode => "dcomp",
            _ => "fp20"
        };
        try { DurableFileWriter.WriteAllText(_path, value, Encoding.UTF8); }
        catch (Exception error) when (IsStorageError(error)) { Disable(error); }
    }

    private static bool IsStorageError(Exception error) =>
        error is IOException or UnauthorizedAccessException or System.Security.SecurityException;

    private void Disable(Exception error)
    {
        CanRemember = false;
        Notice = "无法保存运行时选择，仅本次生效";
        LogManager.Log("[DevMain] preference unavailable: " + error.GetType().Name);
    }
}
