using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;

namespace CF7Launcher.Guardian
{
    /// <summary>
    /// 启动并监控 Flash Player SA 进程。
    /// Flash 退出时通知守护进程清理退出。
    /// </summary>
    public class ProcessManager : IDisposable
    {
        private const uint CloseWindowMessage = 0x0010;
        private const int UnpublishedCloseGraceMs = 700;
        private const int UnpublishedExitWaitMs = 200;

        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);

        [DllImport("user32.dll")]
        private static extern IntPtr GetParent(IntPtr window);

        [DllImport("user32.dll", SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool PostMessageW(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);

        private Process _flashProcess;
        private string _devStopId;
        internal bool ExitConfirmed { get; private set; }
        private Process _ownedFpStop;
        internal bool ForcedFpStop { get; private set; }
        // Serialize the error worker, Reset and shutdown without holding the process
        // lock while WaitForExit raises callbacks.
        private readonly object _projectorStopLock = new object();
        // Includes the separate projector UI's 2500ms WebView teardown budget
        // and time for disposal. The Guardian's 8s exit guard remains the backstop.
        private const int DevExitGraceMs = 4000;
        private readonly object _lock = new object();
        private readonly string _flashPlayerPath;
        private readonly string _swfPath;
        private readonly DateTime _startTime;
        private readonly Action<ProcessStartInfo> _configureStart;

        /// <summary>
        /// Phase 1d：事件携带退出的 Process 引用（二重防御，订阅方可识别是否为当前 attempt 的进程）。
        /// </summary>
        public event Action<Process> OnFlashExited;

        public Process FlashProcess { get { lock (_lock) { return _flashProcess; } } }

        public ProcessManager(string flashPlayerPath, string swfPath, Action<ProcessStartInfo> configureStart = null)
        {
            _flashPlayerPath = flashPlayerPath;
            _swfPath = swfPath;
            _startTime = DateTime.MinValue;
            _configureStart = configureStart;
        }

        public bool Start() => Start(showWithoutActivating: false);

        internal bool Start(bool showWithoutActivating)
        {
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = _flashPlayerPath;
                psi.Arguments = "\"" + _swfPath + "\"";
                psi.UseShellExecute = false;
                if (_configureStart != null) _configureStart(psi);
                else CF7Launcher.Config.FlashStorageEnvironment.Prepare(psi);
                string devStopId = null;
                if (CF7Launcher.Config.DevSwfBackend.Enabled &&
                    string.Equals(psi.FileName, CF7Launcher.Config.DevSwfBackend.Projector, StringComparison.OrdinalIgnoreCase))
                    psi.Environment["CF7_DEV_STOP_ID"] = devStopId = Guid.NewGuid().ToString("N");
                string flashTemp = psi.Environment["TEMP"];
                LogManager.Log("[FlashStorage] child TEMP/TMP=" + flashTemp + " environment="
                    + CF7Launcher.Config.FlashStorageEnvironment.Snapshot().ToString(Newtonsoft.Json.Formatting.None));
                // Passive input still needs a visible projector for MainWindowHandle discovery.
                // Prevent initial activation at process creation, before the early reparent poll.

                lock (_lock)
                {
                    if (_devStopId != null && _flashProcess != null &&
                        (!_flashProcess.HasExited || _flashProcess.ExitCode != 0))
                    {
                        LogManager.Log("event=dev_projector_stop phase=restart_blocked");
                        return false;
                    }
                    _ownedFpStop = null;
                    _flashProcess = OwnedChildProcessJob.Start(psi, showWithoutActivating);
                    _devStopId = devStopId;
                    if (_flashProcess == null)
                        return false;

                    _flashProcess.EnableRaisingEvents = true;
                    _flashProcess.Exited += OnProcessExited;
                }

                LogManager.Log("[Guardian] Flash Player started, PID=" + _flashProcess.Id
                    + " showWithoutActivating=" + showWithoutActivating);
                return true;
            }
            catch (Exception ex)
            {
                LogManager.Log("[Guardian] Failed to start Flash Player: " + ex.Message);
                return false;
            }
        }

        private void OnProcessExited(object sender, EventArgs e)
        {
            Process exited = sender as Process;
            int? exitCode = null;
            TimeSpan uptime = TimeSpan.Zero;

            // Phase 1d：sender 校验——仅当 sender 是当前追踪的 _flashProcess 才传播事件。
            // 防止：retry 场景下旧 Flash 的 Exited 事件晚到、串入新 attempt 的状态机。
            lock (_lock)
            {
                if (_flashProcess == null) return;
                if (!object.ReferenceEquals(exited, _flashProcess))
                {
                    LogManager.Log("[Guardian] Flash Exited from stale process, ignored (pid="
                        + (exited != null ? exited.Id.ToString() : "null") + ")");
                    return;
                }
                try { exitCode = _flashProcess.ExitCode; } catch { }
                try { uptime = DateTime.Now - _flashProcess.StartTime; } catch { }
            }

            LogManager.Log("[Guardian] Flash Player exited, code=" + (exitCode?.ToString() ?? "unknown")
                + ", uptime=" + uptime.TotalSeconds.ToString("F1") + "s");

            if (uptime.TotalSeconds < 5)
            {
                LogManager.Log("[Guardian] WARNING: Flash exited within 5 seconds, possible crash.");
            }

            Action<Process> handler = OnFlashExited;
            if (handler != null)
                handler(exited);
        }

        /// <summary>
        /// 终结 Flash 进程。在 DoExit() 中 Application.ExitThread() 之前调用。
        /// 线程安全，可多次调用。不 Dispose Process 对象（由 Dispose() 负责）。
        /// </summary>
        public void KillFlash()
        {
            KillFlash(FlashProcess);
        }

        internal void KillFlash(Process target)
        {
            if (target == null) return;
            string devStopId;
            lock (_lock)
            {
                if (!ReferenceEquals(target, _flashProcess)) return;
                devStopId = _devStopId;
            }
            if (devStopId != null)
            {
                TryStopDevelopmentProjector(target);
                return;
            }
            try
            {
                if (!target.HasExited)
                {
                    target.CloseMainWindow();
                    // 2000ms 让 Flash 走完正常 cleanup 自然退出 (exit code 0).
                    // 之前 500ms 不够—Flash 收到 WM_CLOSE 后约 140ms 断 socket, 但 cleanup 总时长可达 700-1200ms,
                    // 超时落到 Kill() 时 exit code = -1 (abnormal), 触发 Windows Error Reporting / Flash projector 自身 crash dialog,
                    // 一闪而过的白色系统对话框. 8s ExitGuard 仍在兜底.
                    if (!target.WaitForExit(2000))
                    {
                        target.Kill();
                        if (target.WaitForExit(1000)) lock (_lock) _ownedFpStop = target;
                    }
                }
            }
            catch { }
        }

        // The projector may be hidden, disabled or still reparented. CloseMainWindow
        // is not a delivery guarantee. Signal only this launch and wait on the OS
        // process, never on a socket reply or callback on the launcher's UI thread.
        // A clean process exit is necessary for automatic restart. Save durability
        // still requires a matching projector acknowledgement and storage digest.
        internal bool TryStopDevelopmentProjector(Process target)
        {
            lock (_projectorStopLock)
            {
                string id;
                lock (_lock)
                {
                    if (target == null || !ReferenceEquals(target, _flashProcess) ||
                        !Guid.TryParseExact(_devStopId, "N", out _)) return false;
                    id = _devStopId;
                }
                return StopDevelopmentProjector(target, id);
            }
        }

        private static bool StopDevelopmentProjector(Process target, string id)
        {
            long start = Environment.TickCount64;
            try
            {
                if (target.HasExited) return target.ExitCode == 0;
                using var stop = new EventWaitHandle(false, EventResetMode.ManualReset, @"Local\CF7DevStop_" + id);
                if (!stop.Set()) throw new InvalidOperationException();
                LogManager.Log($"event=dev_projector_stop phase=signal pid={target.Id} tick={start}");
                if (!target.WaitForExit(DevExitGraceMs) && !target.HasExited)
                {
                    LogManager.Log($"event=dev_projector_stop phase=forced_unknown pid={target.Id} elapsed={Environment.TickCount64 - start}");
                    target.Kill();
                    target.WaitForExit(500);
                    return false;
                }
                LogManager.Log($"event=dev_projector_stop phase=exited pid={target.Id} code={target.ExitCode} elapsed={Environment.TickCount64 - start}");
                return target.ExitCode == 0;
            }
            catch (Exception ex)
            {
                LogManager.Log($"event=dev_projector_stop phase=unknown error={ex.GetType().Name}");
                return false;
            }
        }

        internal static bool TryPostUnpublishedBootstrapClose(
            WindowManager.UnpublishedBootstrapCloseTarget target, uint pid)
        {
            return target.Window != IntPtr.Zero && target.Host != IntPtr.Zero && pid != 0
                && GetWindowThreadProcessId(target.Window, out uint owner) != 0 && owner == pid
                && GetParent(target.Window) == target.Host
                && PostMessageW(target.Window, CloseWindowMessage, IntPtr.Zero, IntPtr.Zero);
        }

#if CF7_TEST_SEAMS
        internal Func<Process, WindowManager.UnpublishedBootstrapCloseTarget, string, bool> CloseStartupFlashForTests { get; set; }
#endif

        internal bool TryCloseStartupFlash(Process target, WindowManager.UnpublishedBootstrapCloseTarget window, string phase)
        {
#if CF7_TEST_SEAMS
            if (CloseStartupFlashForTests is { } close) return close(target, window, phase);
#endif
            string devStopId;
            lock (_lock)
            {
                if (target == null || !ReferenceEquals(target, _flashProcess)) return false;
                devStopId = _devStopId;
            }
            if (devStopId != null) return TryStopDevelopmentProjector(target);
            try
            {
                if (target.HasExited) return true;
                bool posted;
                lock (_lock)
                {
                    if (!ReferenceEquals(target, _flashProcess)) return false;
                    // CloseMainWindow skips disabled or reparented windows. Deliver the
                    // ordinary close message to the captured child without changing focus.
                    posted = TryPostUnpublishedBootstrapClose(window, (uint)target.Id);
                }
                LogManager.Log($"[Guardian] {phase} Flash close pid={target.Id} hwnd=0x{window.Window:X} posted={posted}");
                if (!posted) return target.HasExited;
                if (target.WaitForExit(UnpublishedCloseGraceMs))
                {
                    LogManager.Log($"[Guardian] {phase} Flash exited after close message code={target.ExitCode}");
                    return true;
                }
                if (target.HasExited) return true;
                lock (_lock)
                {
                    if (!ReferenceEquals(target, _flashProcess)) return false;
                    LogManager.Log($"[Guardian] {phase} Flash close grace elapsed; terminating owned pid={target.Id}");
                    target.Kill();
                }
                return target.WaitForExit(UnpublishedExitWaitMs);
            }
            catch (Exception ex)
            {
                LogManager.Log($"[Guardian] {phase} Flash close failed: {ex.GetType().Name}");
                return false;
            }
        }

        public void Dispose()
        {
            Process devTarget;
            lock (_lock) devTarget = _devStopId != null ? _flashProcess : null;
            if (devTarget != null) KillFlash(devTarget);
            lock (_lock)
            {
                if (_flashProcess != null)
                {
                    try
                    {
                        if (_devStopId == null && !_flashProcess.HasExited)
                        {
                            _flashProcess.CloseMainWindow();
                            if (!_flashProcess.WaitForExit(3000))
                            {
                                _flashProcess.Kill();
                                if (_flashProcess.WaitForExit(500)) _ownedFpStop = _flashProcess;
                            }
                        }
                    }
                    catch { }
                    try
                    {
                        ForcedFpStop = _devStopId == null && ReferenceEquals(_ownedFpStop, _flashProcess)
                            && _flashProcess.HasExited && _flashProcess.ExitCode == -1;
                        ExitConfirmed = _flashProcess.HasExited && (_flashProcess.ExitCode == 0 || ForcedFpStop);
                    }
                    catch { ExitConfirmed = false; }
                    _flashProcess.Dispose();
                    _flashProcess = null;
                    _devStopId = null;
                }
            }
        }
    }
}
