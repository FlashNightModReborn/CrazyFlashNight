using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO.MemoryMappedFiles;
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
        private static readonly object RendererLock = new();
        private static MemoryMappedFile _rendererPage;
        private static string _rendererSession;

        // Both swf2es routes share the child-specific random stop ID, never
        // the stop event itself. Keep the read side alive only for this launch.
        private static void OpenRendererPage(string id)
        {
            lock (RendererLock)
            {
                _rendererPage?.Dispose();
                _rendererPage = null;
                _rendererSession = id;
                try { _rendererPage = MemoryMappedFile.CreateNew(@"Local\CF7DevRenderer_" + id, 4096); }
                catch (Exception) { /* Optional diagnostic. */ }
            }
        }

        private static void CloseRendererPage(string id)
        {
            lock (RendererLock)
            {
                if (id == null || id != _rendererSession) return;
                _rendererPage?.Dispose();
                _rendererPage = null;
                _rendererSession = null;
            }
        }

        internal static void ReadRasterReceipt(Newtonsoft.Json.Linq.JObject result)
        {
            lock (RendererLock)
            {
                if (_rendererPage == null) return;
                try
                {
                    using var page = _rendererPage.CreateViewAccessor(512, 24, MemoryMappedFileAccess.Read);
                    int seq = page.ReadInt32(0);
                    if (seq == 0 || (seq & 1) != 0) return;
                    Thread.MemoryBarrier();
                    int w = page.ReadInt32(4), h = page.ReadInt32(8), q = page.ReadInt32(12);
                    int request = page.ReadInt32(16), actual = page.ReadInt32(20);
                    Thread.MemoryBarrier();
                    if (page.ReadInt32(0) != seq || w is < 1 or > 16384 || h is < 1 or > 16384 ||
                        q is < 1 or > 4 || request is not (1 or 2 or 4) || actual is < 0 or > 64) return;
                    result["width"] = w;
                    result["height"] = h;
                    result["quality"] = q switch { 1 => "LOW", 2 => "MEDIUM", 3 => "HIGH", _ => "BEST" };
                    result["requestedSamples"] = request;
                    result["actualSamples"] = actual == 0 ? null : new Newtonsoft.Json.Linq.JValue(actual);
                }
                catch (Exception) { /* Leave unknown fields absent. */ }
            }
        }

        internal static string ReadPlayerRenderer()
        {
            lock (RendererLock)
            {
                if (_rendererPage == null) return null;
                try
                {
                    using var page = _rendererPage.CreateViewAccessor(0, 260, MemoryMappedFileAccess.Read);
                    int size = page.ReadInt32(0);
                    if (size is < 1 or > 256) return null;
                    Thread.MemoryBarrier();
                    var bytes = new byte[size];
                    if (page.ReadArray(4, bytes, 0, size) != size) return null;
                    foreach (byte b in bytes) if (b is < 32 or > 126) return null;
                    Thread.MemoryBarrier();
                    if (page.ReadInt32(0) != size) return null;
                    var name = System.Text.Encoding.ASCII.GetString(bytes).Trim();
                    return name.Length == 0 ? null : name;
                }
                catch (Exception) { return null; }
            }
        }
        internal bool ExitConfirmed { get; private set; }
        private Process _ownedFpStop;
        private Process _closeRequested;
        private Process _deliveredSave;
        internal readonly record struct ExitEvidence(bool Confirmed, bool Forced)
        {
            internal ExitEvidence Combine(ExitEvidence other) =>
                new(Confirmed && other.Confirmed, Confirmed && other.Confirmed && (Forced || other.Forced));
        }
        private ExitEvidence _retiredSaveOwners = new(true, false);
        internal sealed class SaveExits
        {
            private readonly HashSet<string> sent = new(StringComparer.OrdinalIgnoreCase);
            private readonly Dictionary<string, ExitEvidence> retired = new(StringComparer.OrdinalIgnoreCase);

            internal void Dispatch(string slot)
            {
                if (!string.IsNullOrEmpty(slot)) sent.Add(slot);
            }

            internal void Retire(ExitEvidence result)
            {
                foreach (string slot in sent)
                    retired[slot] = retired.TryGetValue(slot, out var prior) ? prior.Combine(result) : result;
                sent.Clear();
            }

            internal ExitEvidence For(string slot, ExitEvidence fallback) =>
                sent.Contains(slot) ? default : retired.TryGetValue(slot, out var result) ? result : fallback;
        }

        private readonly SaveExits _slotExits = new();
        internal ExitEvidence ExitFor(string slot)
        {
            lock (_lock) return _slotExits.For(slot, new ExitEvidence(ExitConfirmed, ForcedFpStop));
        }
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
                string textureId = devStopId == null ? null : CF7Launcher.Config.DevSwfBackend.PreparedTexture(psi);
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
                    // A replacement cannot inherit the previous process's shutdown evidence.
                    // Handoff is finalized once per Host, so retain the most restrictive result
                    // across processes which actually received a save. Empty prewarm is exempt.
                    if (_flashProcess != null)
                    {
                        if (!_flashProcess.HasExited) return false;
                        if (ReferenceEquals(_deliveredSave, _flashProcess))
                        {
                            var previous = ExitEvidenceLocked();
                            _slotExits.Retire(previous);
                            _retiredSaveOwners = _retiredSaveOwners.Combine(previous);
                            LogManager.Log($"event=handoff_player_retired pid={_flashProcess.Id} confirmed={previous.Confirmed} forced={previous.Forced}");
                        }
                    }
                    _deliveredSave = _closeRequested = null;
                    _ownedFpStop = null;
                    if (devStopId != null) OpenRendererPage(devStopId);
                    try { _flashProcess = OwnedChildProcessJob.Start(psi, showWithoutActivating); }
                    catch { CloseRendererPage(devStopId); throw; }
                    _devStopId = devStopId;
                    if (_flashProcess == null) { CloseRendererPage(devStopId); return false; }

                    _flashProcess.EnableRaisingEvents = true;
                    _flashProcess.Exited += OnProcessExited;
                    if (textureId != null && !_flashProcess.HasExited)
                        CF7Launcher.Config.DevSwfBackend.PublishTexture(_flashProcess, textureId);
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
                CloseRendererPage(_devStopId);
                CF7Launcher.Config.DevSwfBackend.RetireTexture(exited);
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

        // Count a response as potentially delivered before the asynchronous send. A lost
        // acknowledgement is not evidence that no player received the role.
        internal void MarkSaveDispatch(Process target, string slot)
        {
            lock (_lock)
            {
                if (target != null && ReferenceEquals(target, _flashProcess))
                {
                    _deliveredSave = target;
                    _slotExits.Dispatch(slot);
                }
                else
                {
                    _retiredSaveOwners = default;
                    _slotExits.Dispatch(slot);
                    _slotExits.Retire(default);
                }
            }
        }

        private ExitEvidence ExitEvidenceLocked()
        {
            if (_flashProcess == null || !_flashProcess.HasExited) return default;
            bool forced = _devStopId == null && ReferenceEquals(_ownedFpStop, _flashProcess)
                && _flashProcess.ExitCode == -1;
            return new(_flashProcess.ExitCode == 0 || forced, forced);
        }

        internal bool RequestCloseBeforeDetach(WindowManager windows, Process target = null)
        {
            if (windows == null) return false;
            try
            {
                lock (_lock)
                {
                    target ??= _flashProcess;
                    if (_devStopId != null || target == null || !ReferenceEquals(target, _flashProcess)
                        || target.HasExited) return false;
                    if (ReferenceEquals(_closeRequested, target)) return true;
                    bool posted = windows.TryRequestAttachedClose((uint)target.Id);
                    if (posted) _closeRequested = target;
                    LogManager.Log($"event=fp_projector_close phase=attached pid={target.Id} posted={posted}");
                    return posted;
                }
            }
            catch (Exception error)
            {
                LogManager.Log("event=fp_projector_close phase=failed error=" + error.GetType().Name);
                return false;
            }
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
                    bool requested;
                    lock (_lock) requested = ReferenceEquals(_closeRequested, target);
                    if (!requested)
                    {
                        bool sent = target.CloseMainWindow();
                        LogManager.Log($"event=fp_projector_close phase=fallback pid={target.Id} posted={sent}");
                    }
                    // 2000ms 让 Flash 走完正常 cleanup 自然退出 (exit code 0).
                    // 之前 500ms 不够—Flash 收到 WM_CLOSE 后约 140ms 断 socket, 但 cleanup 总时长可达 700-1200ms,
                    // 超时落到 Kill() 时 exit code = -1 (abnormal), 触发 Windows Error Reporting / Flash projector 自身 crash dialog,
                    // 一闪而过的白色系统对话框. 8s ExitGuard 仍在兜底.
                    if (!target.WaitForExit(2000))
                    {
                        LogManager.Log($"event=fp_projector_close phase=forced pid={target.Id}");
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
                if (!target.WaitForExit(UnpublishedExitWaitMs)) return false;
                lock (_lock) if (ReferenceEquals(target, _flashProcess)) _ownedFpStop = target;
                return true;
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
                        var last = ExitEvidenceLocked();
                        _slotExits.Retire(last);
                        var all = _retiredSaveOwners.Combine(last);
                        ExitConfirmed = all.Confirmed;
                        ForcedFpStop = all.Forced;
                    }
                    catch { ExitConfirmed = false; }
                    CF7Launcher.Config.DevSwfBackend.RetireTexture(_flashProcess);
                    _flashProcess.Dispose();
                    _flashProcess = null;
                    CloseRendererPage(_devStopId);
                    _devStopId = null;
                }
            }
        }
    }
}
