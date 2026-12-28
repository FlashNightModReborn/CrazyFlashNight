using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Windows.Forms;
using CF7Launcher.Config;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Guardian;

// The backend fixes the whole save context before the main window is created.
// No process ever swaps an already constructed save or socket authority.
internal sealed class DevBackendSwitch
{
    private const string TrialLockReason = "试验槽已锁定主运行时，请结束本次试验后再切换。";
    private const string Flash = "fp20";
    private const string Test = DevSwfBackend.Mode;
    private const string Visual = DevSwfBackend.VisualMode;
    private readonly string _root, _flashPath;
    private readonly GuardianForm _form;
    private readonly GameLaunchFlow _flow;
    private readonly BootstrapPanel _panel;
    private readonly Timer _timeout = new Timer { Interval = 20000 };
    private int _request;
    private static ProcessStartInfo _restart;

    private static string Current => !DevSwfBackend.Enabled ? Flash :
        DevSwfBackend.DirectVisual ? Visual : Test;
    private static bool Known(string mode) => mode is Flash or Test or Visual;

    internal DevBackendSwitch(string root, string flashPath, GuardianForm form, GameLaunchFlow flow)
    {
        _root = root;
        _flashPath = flashPath;
        _form = form;
        _flow = flow;
        _panel = form.BootstrapPanel;
        _timeout.Tick += (_, _) => Abort("未能安全结束预热，请稍后重试。");
        _panel.Disposed += (_, _) => _timeout.Dispose();
        _panel.InitialNavigationCompleted += () => Status();
        _panel.DevBackendCommand += Command;
        var preference = DevSwfBackend.Preference;
        if (preference != null)
        {
            _flow.OnStateChanged += (state, _, _) =>
            {
                if (!preference.CanRemember) return;
                preference.Observe(state);
                if (!preference.CanRemember) Status();
            };
        }
    }

    private static string Entry(string root, bool candidate) => candidate
        ? Path.Combine(root, "automation", "dev.ps1")
        : Path.Combine(root, "CRAZYFLASHER7MercenaryEmpire.exe");

    private bool Available(string target) => File.Exists(Entry(_root, DevSwfBackend.Candidate))
        && (target switch {
            Flash => File.Exists(_flashPath),
            Test or Visual => DevSwfBackend.Installed(),
            _ => false
        });

    private void Status(string error = "")
    {
        if (_panel.IsDisposed || _form.IsShutdownAdmissionClosed) return;
        _panel.PostToWeb(JsonConvert.SerializeObject(new {
            type = "bootstrap", cmd = "dev_backend_status_resp", backend = Current,
            available = Available(Current == Flash ? Test : Flash),
            fpAvailable = Available(Flash), wgcAvailable = Available(Test), visualAvailable = Available(Visual),
            comparison = DevSwfBackend.Comparing, trialLocked = DevSwfBackend.TrialActive,
            remember = DevSwfBackend.Preference?.CanRemember == true,
            notice = DevSwfBackend.Preference?.Notice,
            busy = _panel.DevBackendChanging, interpolationEnabled = false, error
        }));
    }

    internal static bool CanSwitch(string current, string target, string state, bool silent, bool busy)
        => !busy && (state == "Idle" || silent)
            && Known(current) && Known(target) && current != target;

    // Neither swf2es presentation path admits interpolation in this test release.
    // Leave any older preference in the isolated profile untouched.
    internal static bool InterpolatesMotion(string root) => false;

    private void Command(JObject message)
    {
        if (_form.IsShutdownAdmissionClosed) return;
        if ((string)message["cmd"] == "dev_backend_status") { Status(); return; }
        if ((string)message["cmd"] != "dev_backend_switch") return;
        // Reject before cancelling a silent prewarm or scheduling a restart.
        if (DevSwfBackend.TrialActive) { Status(TrialLockReason); return; }
        var target = message["backend"]?.Type == JTokenType.String ? (string)message["backend"] : null;
        if (!CanSwitch(Current, target, _flow.CurrentState, _flow.IsInSilentPrewarm, _panel.DevBackendChanging))
        {
            Status("只可在启动页空闲时切换主运行时。");
            return;
        }
        if (!Available(target)) { Status("播放器组件不完整，请更新后重试。"); return; }
        _panel.DevBackendChanging = true;
        int request = ++_request;
        _timeout.Start();
        Status();
        // Do not close a WebView from its own web-message notification.
        _panel.BeginInvoke((Action)(() => {
            if (_panel.IsDisposed || _form.IsShutdownAdmissionClosed || request != _request) return;
            if (_flow.CurrentState == "Idle") Commit(request, target);
            else if (_flow.IsInSilentPrewarm)
                _flow.Reset(() => {
                    if (!_panel.IsDisposed && _panel.IsHandleCreated)
                        _panel.BeginInvoke((Action)(() => Commit(request, target)));
                }, "dev_backend_switch");
            else Abort("启动状态已变化，切换已取消。");
        }));
    }

    private void Abort(string error)
    {
        ++_request;
        _timeout.Stop();
        _panel.DevBackendChanging = false;
        Status(error);
    }

    private void Commit(int request, string target)
    {
        if (_panel.IsDisposed || _form.IsShutdownAdmissionClosed || request != _request) return;
        if (DevSwfBackend.TrialActive) { Abort(TrialLockReason); return; }
        if (!_panel.DevDocumentActive || _flow.CurrentState != "Idle" || !Available(target) || target == Current)
        {
            Abort("启动状态已变化，切换已取消。");
            return;
        }
        _timeout.Stop();
        var next = BuildRestart(_root, DevSwfBackend.Candidate, target,
            DevSwfBackend.Preference?.CanRemember == true);
        LogManager.Log("[DevMain] switch " + Current + " -> " + target + ", prior state=Idle");
        _form.Close();
        if (_form.IsShutdownAdmissionClosed) _restart = next;
        else Abort("退出保护未通过，当前运行时已保留。");
    }

    // The document supplies only a known mode. A deployed Git install re-enters
    // the verified root bootstrap, never a PowerShell build or an arbitrary exe.
    internal static ProcessStartInfo BuildRestart(string root, bool candidate, string target, bool remember = false)
    {
        if (!Known(target)) throw new ArgumentException("Unknown player.", nameof(target));
        var next = new ProcessStartInfo {
            FileName = candidate
                ? Path.Combine(Environment.SystemDirectory, "WindowsPowerShell", "v1.0", "powershell.exe")
                : Entry(root, false),
            UseShellExecute = false, WorkingDirectory = root
        };
        next.Environment.Remove(DevSwfBackend.RestartKey);
        next.Environment.Remove(DevSwfBackend.RememberKey);
        next.Environment.Remove(DevSwfBackend.SafeKey);
        if (remember) next.Environment[DevSwfBackend.RememberKey] = target;
        foreach (string key in next.Environment.Keys.Where(key =>
                     key.StartsWith("CF7_DEV_", StringComparison.OrdinalIgnoreCase)).ToArray())
            next.Environment.Remove(key);
        if (!candidate)
        {
            next.Environment[DevSwfBackend.RestartKey] = target;
            return next;
        }
        foreach (var value in new [] { "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File",
            Entry(root, true), "-ReuseOnly", "-MainBackend", target switch {
                Visual => "Swf2EsDirect", Test => "Swf2Es", Flash => "FP20",
                _ => throw new InvalidOperationException("Unknown player.")
            } })
            next.ArgumentList.Add(value);
        next.Environment["CF7_DEV_VISUAL"] = target == Visual ? "1" : "0";
        next.Environment["CF7_DEV_VISUAL_HUD"] = target == Visual ? "1" : "0";
        next.Environment["CF7_DEV_INTERNAL_DRS"] = target == Flash ? "0" : "1";
        next.Environment["CF7_DEV_EXPECTED_RUNTIME"] = Path.TrimEndingDirectorySeparator(AppContext.BaseDirectory);
        return next;
    }

    // Called only on a successful Run return, after the shutdown fence, old
    // child teardown, ports cleanup, trust cleanup and singleton release.
    internal static void RestartAfterExit()
    {
        var next = _restart;
        _restart = null;
        if (next == null) return;
        try { using var child = Process.Start(next); }
        catch (Exception ex)
        {
            MessageBox.Show("重启失败，请重新打开启动器。\n" + ex.Message, "CF7");
        }
    }
}
