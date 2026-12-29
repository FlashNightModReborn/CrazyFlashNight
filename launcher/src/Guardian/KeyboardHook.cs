using System;
using CF7Launcher.Guardian.InputOwnership;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;

namespace CF7Launcher.Guardian
{
    /// <summary>
    /// 低级键盘钩子运行在专用消息线程上。
    /// 拦截 Ctrl+W/R/P/O（Flash SA 原生快捷键）和 Ctrl+F/Q（Guardian 动作键）。
    /// 按会话的实时前台和当前文本租约决定是否派发快捷键。
    /// </summary>
    public class KeyboardHook : IDisposable, IPanelEscapeSource
    {
        [DllImport("user32.dll", SetLastError = true)]
        private static extern IntPtr SetWindowsHookEx(int idHook, LowLevelKeyboardProc lpfn, IntPtr hMod, uint dwThreadId);

        [DllImport("user32.dll", SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool UnhookWindowsHookEx(IntPtr hhk);

        [DllImport("user32.dll")]
        private static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern IntPtr GetModuleHandle(string lpModuleName);

        [DllImport("user32.dll")]
        private static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern int GetMessage(out MSG lpMsg, IntPtr hWnd, uint wMsgFilterMin, uint wMsgFilterMax);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool PeekMessage(out MSG lpMsg, IntPtr hWnd, uint wMsgFilterMin, uint wMsgFilterMax, uint removeMsg);

        [DllImport("user32.dll")]
        private static extern bool TranslateMessage(ref MSG lpMsg);

        [DllImport("user32.dll")]
        private static extern IntPtr DispatchMessage(ref MSG lpMsg);

        [DllImport("user32.dll")]
        private static extern bool PostThreadMessage(uint idThread, uint Msg, IntPtr wParam, IntPtr lParam);

        [DllImport("kernel32.dll")]
        private static extern uint GetCurrentThreadId();

        [StructLayout(LayoutKind.Sequential)]
        private struct MSG
        {
            public IntPtr hwnd;
            public uint message;
            public IntPtr wParam;
            public IntPtr lParam;
            public uint time;
            public int pt_x;
            public int pt_y;
            public uint lPrivate;
        }

        private delegate IntPtr LowLevelKeyboardProc(int nCode, IntPtr wParam, IntPtr lParam);

        private const int WH_KEYBOARD_LL = 13;
        private const int WM_KEYDOWN = 0x0100;
        private const int WM_KEYUP = 0x0101;
        private const int WM_SYSKEYDOWN = 0x0104;
        private const int WM_SYSKEYUP = 0x0105;
        private const int WM_QUIT = 0x0012;

        private const uint VK_CONTROL = 0x11;
        private const uint VK_LCONTROL = 0xA2;
        private const uint VK_RCONTROL = 0xA3;
        private const uint VK_ESCAPE = 0x1B;

        private IntPtr _hookId;
        private readonly LowLevelKeyboardProc _proc;
        private readonly Func<(IntPtr Handle, int Error)> _installNative;
        private readonly Action<IntPtr> _releaseNative;
        private readonly int _installTimeoutMs;
        private Thread _thread;
        private volatile uint _threadId;
        private volatile bool _running;
        private int _disposed;
        internal string InstallFailure { get; private set; }
        internal bool IsInstalled => _running && Volatile.Read(ref _hookId) != IntPtr.Zero;

        // 仅拦截的键（Ctrl+ 组合）
        private readonly HashSet<uint> _blockedVks;
        // 拦截后需要触发动作的键 → action 回调
        private readonly Dictionary<uint, Action> _actionVks;
        private readonly uint _myPid;
        private bool _leftCtrlHeld, _rightCtrlHeld;
        private bool _ctrlHeld { get { return _leftCtrlHeld || _rightCtrlHeld; } }
        [DllImport("user32.dll")] private static extern short GetAsyncKeyState(int vk);

        internal static bool ControlSideAfterEvent(uint side, uint vk, bool down, bool asyncHeld)
        {
            // LL 回调内当前键的异步状态仍是上一边沿，当前键只服从事件。
            return vk == side ? down : asyncHeld;
        }

        private volatile SessionInputAuthority _r1;
        private Func<bool> _r1Foreground;
        private Func<bool> _shortcutForeground;
        private Action<Action> _postShortcut;
        private long _lastObservationGeneration;
        private (long Generation, ulong Lease, int GameEpoch)? _leftCtrlStamp, _rightCtrlStamp;
        internal void BindPassiveInput(SessionInputAuthority authority, Func<bool> exactForeground,
            Action<Action> postShortcut = null, Func<bool> shortcutForeground = null)
        {
            _r1Foreground = exactForeground;
            _shortcutForeground = shortcutForeground ?? exactForeground;
            _postShortcut = postShortcut;
            _r1 = authority;
        }
        internal Func<int, short> ReadAsyncKeyState = GetAsyncKeyState;
        internal Func<bool> LiveForegroundProbeForTests;

        private void ReconcileKeyState(uint vk, bool down)
        {
            _leftCtrlHeld = ControlSideAfterEvent(VK_LCONTROL, vk, down, (ReadAsyncKeyState((int)VK_LCONTROL) & 0x8000) != 0);
            _rightCtrlHeld = ControlSideAfterEvent(VK_RCONTROL, vk, down, (ReadAsyncKeyState((int)VK_RCONTROL) & 0x8000) != 0);
            // 被本 hook 消费的 down 可能未更新 OS 异步键态，不能用 false 清其长按锁存。
            // 外部前台的事件不被我们消费，此时可清理外部释放遗留的锁存。
            bool external = _r1 == null && !IsLiveApplicationForeground();
            _physicalKeysDown.RemoveWhere(key => (key != vk || down)
                && (external || (!_dialogueConsumedKeys.Contains(key) && !_shortcutConsumedKeys.Contains(key)))
                && (ReadAsyncKeyState((int)key) & 0x8000) == 0);
            _dialogueConsumedKeys.RemoveWhere(key => (key != vk || down) && !_physicalKeysDown.Contains(key));
            _shortcutConsumedKeys.RemoveWhere(key => (key != vk || down) && !_physicalKeysDown.Contains(key));
        }
        // Escape 拦截（全屏时动态启用）
        private volatile bool _escEnabled;
        // 面板 ESC 拦截（与 _escEnabled 独立）
        private volatile bool _panelEscEnabled;
        public bool PanelEscEnabled { get { return _panelEscEnabled; } }
        public void SetPanelEscapeEnabled(bool enabled) { _panelEscEnabled = enabled; }
        internal Func<Action> CapturePanelEscapeAction;

        // native_interaction ESC（NPC 菜单 / pinned tooltip 存活时吞掉 ESC 转交宿主关闭）。
        // 探针由 GuardianForm.SetInteractionEscSurface 注入，在本钩子专用线程同步调用，
        // 必须 O(1) 返回；实现侧异常按 false 处理，绝不让宿主代码异常逃出钩子回调。
        private volatile Func<bool> _interactionEscProbe;
        internal volatile Func<bool> MotionSkipActive;
        private volatile Func<uint, Action> _dialogueKeyProbe;
        private volatile Action<uint> _dialogueKeyReleaseProbe;
        private volatile Func<uint, Action> _stageHubKeyProbe;
        private readonly HashSet<uint> _physicalKeysDown = new HashSet<uint>();
        private readonly HashSet<uint> _shortcutConsumedKeys = new HashSet<uint>();
        private readonly HashSet<uint> _dialogueConsumedKeys = new HashSet<uint>();
        public void SetDialogueKeyProbe(Func<uint, Action> probe) { _dialogueKeyProbe = probe; }
        public void SetDialogueKeyReleaseProbe(Action<uint> probe) { _dialogueKeyReleaseProbe = probe; }
        public void SetStageHubKeyProbe(Func<uint, Action> probe) { _stageHubKeyProbe = probe; }
        public void SetInteractionEscapeProbe(Func<bool> probe) { _interactionEscProbe = probe; }

        private void NotifyDialogueKeyReleased(uint vk)
        {
            Action<uint> probe = _dialogueKeyReleaseProbe;
            if (probe == null) return;
            void Deliver() { try { probe(vk); } catch { } }
            if (_postShortcut == null) ThreadPool.QueueUserWorkItem(_ => Deliver());
            else
            {
                try { _postShortcut(Deliver); }
                catch (InvalidOperationException) { ThreadPool.QueueUserWorkItem(_ => Deliver()); }
            }
        }

        public bool TextInputActive => _r1?.CurrentTextLease.HasValue == true;
        public bool InteractionEscActive
        {
            get
            {
                Func<bool> p = _interactionEscProbe;
                if (p == null) return false;
                try { return p(); } catch { return false; }
            }
        }

        public KeyboardHook() : this(null, null, 2000)
        {
        }

        internal KeyboardHook(Func<(IntPtr Handle, int Error)> installNative, Action<IntPtr> releaseNative, int installTimeoutMs)
        {
            _installNative = installNative ?? InstallNativeHook;
            _releaseNative = releaseNative ?? ReleaseNativeHook;
            _installTimeoutMs = installTimeoutMs;
            _myPid = (uint)System.Diagnostics.Process.GetCurrentProcess().Id;
            _proc = HookCallback;

            _blockedVks = new HashSet<uint>();
            _blockedVks.Add(0x57); // W
            _blockedVks.Add(0x52); // R
            _blockedVks.Add(0x50); // P
            _blockedVks.Add(0x4F); // O
            _blockedVks.Add(0x46); // F：前台全屏
            _blockedVks.Add(0x51); // Q：前台紧急退出
            // 0x47 (G) 由 GuardianForm 按 config.devGpuProbeHotkey 动态启用，玩家版不注入

            _actionVks = new Dictionary<uint, Action>();
        }

        /// <summary>
        /// 注册拦截后的动作回调（UI 线程安全：回调在专用线程触发，调用方需自行 BeginInvoke）
        /// </summary>
        public void RegisterAction(uint vk, Action callback)
        {
            _actionVks[vk] = callback;
        }

        /// <summary>
        /// 运行时把 vk 加入 Ctrl+&lt;vk&gt; 拦截列表。
        /// 用于按 config 决定是否启用某些开发用快捷键（如 Ctrl+G GPU probe）。
        /// </summary>
        public void EnableBlockedVk(uint vk)
        {
            _blockedVks.Add(vk);
        }

        /// <summary>
        /// 动态启用/禁用 Escape 键拦截（全屏时启用）
        /// </summary>
        public void SetEscapeEnabled(bool enabled)
        {
            _escEnabled = enabled;
        }

        public bool Install()
        {
            if (_thread != null || Volatile.Read(ref _disposed) != 0)
                return false;
            _running = true;
            var ready = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
            _thread = new Thread(() => RunMessageLoop(ready)) { IsBackground = true, Name = "CF7 Keyboard Hook" };
            try
            {
                _thread.Start();
                InstallFailure = ready.Task.Wait(_installTimeoutMs) ? ready.Task.Result : "install_timeout";
                if (InstallFailure == null && Volatile.Read(ref _hookId) == IntPtr.Zero)
                    InstallFailure = "hook_unavailable_after_install";
            }
            catch (Exception ex)
            {
                InstallFailure = "install_thread_failed=" + ex.GetType().Name;
            }
            if (InstallFailure != null) StopMessageLoop();
            LogManager.Log("[KeyboardHook] Install " + (InstallFailure ?? "OK"));
            return InstallFailure == null;
        }

        private (IntPtr Handle, int Error) InstallNativeHook()
        {
            IntPtr module = GetModuleHandle(null);
            if (module == IntPtr.Zero) return (IntPtr.Zero, Marshal.GetLastWin32Error());
            IntPtr hook = SetWindowsHookEx(WH_KEYBOARD_LL, _proc, module, 0);
            return (hook, hook == IntPtr.Zero ? Marshal.GetLastWin32Error() : 0);
        }

        private static void ReleaseNativeHook(IntPtr hook)
        {
            if (!UnhookWindowsHookEx(hook))
                LogManager.Log("[KeyboardHook] Unhook failed: win32=" + Marshal.GetLastWin32Error());
        }

        private void RunMessageLoop(TaskCompletionSource<string> ready)
        {
            IntPtr ownedHook = IntPtr.Zero;
            try
            {
                // Create the message queue before publishing the thread ID used for shutdown.
                PeekMessage(out _, IntPtr.Zero, 0, 0, 0);
                _threadId = GetCurrentThreadId();
                if (!_running) return;
                var (hook, error) = _installNative();
                ownedHook = hook;
                if (hook == IntPtr.Zero)
                {
                    ready.TrySetResult("native_install_failed win32=" + error);
                    return;
                }
                if (!_running) return;
                Volatile.Write(ref _hookId, hook);
                ready.TrySetResult(null);
                while (_running)
                {
                    int status = GetMessage(out MSG msg, IntPtr.Zero, 0, 0);
                    if (status <= 0)
                    {
                        if (status < 0) LogManager.Log("[KeyboardHook] Message pump failed: win32=" + Marshal.GetLastWin32Error());
                        break;
                    }
                    TranslateMessage(ref msg);
                    DispatchMessage(ref msg);
                }
            }
            catch (Exception ex)
            {
                if (!ready.TrySetResult("native_install_exception=" + ex.GetType().Name))
                    LogManager.Log("[KeyboardHook] Message pump failed: " + ex.GetType().Name);
            }
            finally
            {
                _running = false;
                Volatile.Write(ref _hookId, IntPtr.Zero);
                _threadId = 0;
                try { if (ownedHook != IntPtr.Zero) _releaseNative(ownedHook); }
                finally { ready.TrySetResult("install_canceled"); }
            }
        }

        private void StopMessageLoop()
        {
            _running = false;
            uint threadId = _threadId;
            if (threadId != 0) PostThreadMessage(threadId, WM_QUIT, IntPtr.Zero, IntPtr.Zero);
        }

        /// <summary>
        /// 钩子回调——在专用线程上运行，极轻量。
        /// 拦截逻辑 + 动作触发分离：拦截在微秒级返回，动作通过 ThreadPool 异步执行。
        /// </summary>
        private IntPtr HookCallback(int nCode, IntPtr wParam, IntPtr lParam)
        {
            if (IsInstalled && nCode >= 0 && ProcessKeyEdge(wParam.ToInt32(), lParam) != IntPtr.Zero) return new IntPtr(1);
            return CallNextHookEx(Volatile.Read(ref _hookId), nCode, wParam, lParam);
        }

        internal IntPtr ProcessKeyEdge(int msg, IntPtr lParam)
        {
            {
                uint vk = (uint)Marshal.ReadInt32(lParam);
                if (vk == VK_CONTROL) vk = (Marshal.ReadInt32(lParam, 8) & 1) != 0 ? VK_RCONTROL : VK_LCONTROL;
                bool down = msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN;
                bool up = msg == WM_KEYUP || msg == WM_SYSKEYUP;
                if(_r1 is { } input && !CanObserveForeground(input)) {
                    if(up) {
                        _physicalKeysDown.Remove(vk);
                        if (_dialogueConsumedKeys.Remove(vk)) NotifyDialogueKeyReleased(vk);
                        _shortcutConsumedKeys.Remove(vk);
                        input.ObserveSuppressedRelease((int)vk,(Marshal.ReadInt32(lParam,8)&0x10)!=0 ?
                            InputObservationSource.Injected : InputObservationSource.Unmarked);
                    }
                    return IntPtr.Zero;
                }
                if (_r1 is { } session && _lastObservationGeneration != session.ObservationGeneration) {
                    _physicalKeysDown.Clear();
                    _shortcutConsumedKeys.Clear();
                    if (_dialogueConsumedKeys.Count > 0)
                    {
                        _dialogueConsumedKeys.Clear();
                        NotifyDialogueKeyReleased(0);
                    }
                    _lastObservationGeneration = session.ObservationGeneration;
                }
                ReconcileKeyState(vk, down);
                bool repeated = down && !_physicalKeysDown.Add(vk);
                if (up) _physicalKeysDown.Remove(vk);
                if (_r1 != null && (vk is VK_LCONTROL or VK_RCONTROL) && !repeated)
                {
                    // Control may be held from outside the window or from an editor.
                    // Only a fresh local Down in this same focus interval starts a chord.
                    var stamp = down && _shortcutForeground() && !_r1.IsSuppressed((int)vk) ? _r1.ShortcutStamp : null;
                    if (vk == VK_LCONTROL) _leftCtrlStamp = stamp; else _rightCtrlStamp = stamp;
                }

                // 文字输入期间全部放行：清掉本键的历史消费标记，保证退出输入后
                // 第一次真实按键不会被"已消费"状态误吞。
                if (TextInputActive || (_r1 != null && !_shortcutForeground()))
                {
                    _shortcutConsumedKeys.Remove(vk);
                    if (_dialogueConsumedKeys.Remove(vk)) NotifyDialogueKeyReleased(vk);
                    return TraceDecision(vk, msg, lParam, false);
                }

                if (_shortcutConsumedKeys.Contains(vk))
                {
                    if (up) _shortcutConsumedKeys.Remove(vk);
                    if ((down || up) && IsLiveApplicationForeground()) return TraceDecision(vk, msg, lParam, true);
                }

                // 对话按一次推进一次。先于显示而已按住的互动键也不能被自动重复采纳。
                // 捕获的 Action 已绑定当时行号；不得在异步执行时重新选择当前对话。
                if (_dialogueConsumedKeys.Contains(vk))
                {
                    if (up && _dialogueConsumedKeys.Remove(vk)) NotifyDialogueKeyReleased(vk);
                    if ((down || up) && IsLiveApplicationForeground()) return TraceDecision(vk, msg, lParam, true);
                }
                // A held key on return from a text field, modal or another app
                // cannot start a shortcut on repeat. Its actual Up clears suppression.
                if (down && _r1 != null && (repeated || _r1.IsSuppressed((int)vk)))
                    return TraceDecision(vk, msg, lParam, false);
                if (down && !repeated && msg == WM_KEYDOWN && !_ctrlHeld
                    && !_physicalKeysDown.Contains(0x10) && !_physicalKeysDown.Contains(0xA0)
                    && !_physicalKeysDown.Contains(0xA1) && !_physicalKeysDown.Contains(0x12)
                    && !_physicalKeysDown.Contains(0xA4) && !_physicalKeysDown.Contains(0xA5)
                    && !_panelEscEnabled && !(vk == VK_ESCAPE && InteractionEscActive)
                    && (_r1 == null || _r1.IsGameKeyboardAdmitted) && IsLiveApplicationForeground())
                {
                    Action dialogueAction = null;
                    try { dialogueAction = _dialogueKeyProbe?.Invoke(vk); } catch { }
                    if (dialogueAction != null)
                    {
                        _dialogueConsumedKeys.Add(vk);
                        return TraceDecision(vk, msg, lParam, true, dialogueAction);
                    }
                    if (!InteractionEscActive)
                    {
                        Action stageHubAction = null;
                        try { stageHubAction = _stageHubKeyProbe?.Invoke(vk); } catch { }
                        if (stageHubAction != null)
                        {
                            _dialogueConsumedKeys.Add(vk);
                            return TraceDecision(vk, msg, lParam, true, stageHubAction);
                        }
                    }
                }

                if (msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN)
                {
                    bool shouldBlock = false;

                    // Ctrl + 被保护键
                    if (_ctrlHeld && _blockedVks.Contains(vk))
                    {
                        var stamp = _r1?.ShortcutStamp;
                        shouldBlock = _r1 == null || stamp.HasValue &&
                            ((_leftCtrlHeld && _leftCtrlStamp == stamp) || (_rightCtrlHeld && _rightCtrlStamp == stamp));
                    }

                    // 对白已在前面优先处理。面板和交互仍独占 Esc；仅让全屏退出让位给
                    // 当前可跳过的暂停影片。按键照常经过 R1，AS2 仍负责准入和结束。
                    if (vk == VK_ESCAPE)
                    {
                        shouldBlock = _panelEscEnabled || InteractionEscActive;
                        if (!shouldBlock && _escEnabled)
                        {
                            bool movie = false;
                            try { movie = _r1?.IsGameKeyboardAdmitted == true && MotionSkipActive?.Invoke() == true; }
                            catch { }
                            shouldBlock = !movie;
                        }
                    }

                    if (shouldBlock && ShouldInterceptForOurApp())
                    {
                        // Capture a panel owner now, before the queued worker/UI callbacks.
                        Action capturedEscape=vk==VK_ESCAPE ? CapturePanelEscapeAction?.Invoke() : null;
                        if(vk==VK_ESCAPE && _panelEscEnabled && capturedEscape==null)return TraceDecision(vk,msg,lParam,false);
                        _shortcutConsumedKeys.Add(vk);
                        // 触发动作回调（异步，不阻塞钩子线程）
                        bool panelEscAtCapture=_panelEscEnabled;
                        Action shortcut = capturedEscape;
                        if (shortcut == null && _actionVks.TryGetValue(vk, out var action) && action != null)
                        {
                            shortcut = () => { if (vk != VK_ESCAPE || panelEscAtCapture == _panelEscEnabled) action(); };
                        }
                        return TraceDecision(vk, msg, lParam, true, shortcut);
                    }
                }
                return TraceDecision(vk, msg, lParam, false);
            }
        }

        private IntPtr TraceDecision(uint vk, int message, IntPtr data, bool blocked, Action action = null)
        {
            if(_r1 is {} input && (message is WM_KEYDOWN or WM_SYSKEYDOWN or WM_KEYUP or WM_SYSKEYUP)) {
                var source = (Marshal.ReadInt32(data,8)&0x10)!=0 ? InputObservationSource.Injected : InputObservationSource.Unmarked;
                bool down = message is WM_KEYDOWN or WM_SYSKEYDOWN;
                if (!CanObserveForeground(input)) {
                    _shortcutConsumedKeys.Remove(vk);
                    if (_dialogueConsumedKeys.Remove(vk)) NotifyDialogueKeyReleased(vk);
                    if (!down) input.ObserveSuppressedRelease((int)vk,source);
                    return IntPtr.Zero;
                }
                var stamp = input.ShortcutStamp;
                bool hostKeyboard = _shortcutForeground();
                if (!hostKeyboard) input.SetBusinessEligible(false, "local_window");
                if (blocked && (!hostKeyboard || !stamp.HasValue)) {
                    _shortcutConsumedKeys.Remove(vk);
                    if (_dialogueConsumedKeys.Remove(vk)) NotifyDialogueKeyReleased(vk);
                    blocked = false;
                }
                input.ObserveKey((int)vk,down,!blocked && hostKeyboard && stamp.HasValue,source:source);
                if (blocked && action != null) {
                    void Deliver() {
                        if (_r1Foreground() && _shortcutForeground() && input.ShortcutStamp == stamp) action();
                    }
                    if (_postShortcut == null) ThreadPool.QueueUserWorkItem(_ => Deliver());
                    else try { _postShortcut(Deliver); } catch (InvalidOperationException) { }
                }
            }
            else if (blocked && action != null) ThreadPool.QueueUserWorkItem(_ => action());
            if (CF7Launcher.Diagnostic.FocusTrace.Enabled &&
                (vk == 0x57 || vk == 0x41 || vk == 0x53 || vk == 0x44 || vk == 0x52
                    || vk == VK_LCONTROL || vk == VK_RCONTROL))
                CF7Launcher.Diagnostic.FocusTrace.Record("keyboard.decision", new {
                    hook = "KeyboardHook", vk, message, blocked,
                    leftCtrl = _leftCtrlHeld, rightCtrl = _rightCtrlHeld,
                    hookTime = unchecked((uint)Marshal.ReadInt32(data, 12)),
                    flags = Marshal.ReadInt32(data, 8),
                    foreground = GetForegroundWindow().ToInt64(),
                    liveApplicationForeground = IsLiveApplicationForeground()
                });
            return blocked ? new IntPtr(1) : IntPtr.Zero;
        }

        private bool CanObserveForeground(SessionInputAuthority input)
        {
            if (_r1Foreground()) return input.ForegroundEligible;
            input.SetForeground(false);
            return false;
        }

        private bool ShouldInterceptForOurApp() => IsLiveApplicationForeground() && !TextInputActive;

        private bool IsLiveApplicationForeground()
        {
            if (_r1 != null) return _r1.ForegroundEligible && _r1Foreground();
            if (LiveForegroundProbeForTests != null) return LiveForegroundProbeForTests();
            IntPtr foreground = GetForegroundWindow();
            if (foreground == IntPtr.Zero) return false;
            uint pid;
            GetWindowThreadProcessId(foreground, out pid);
            return pid == _myPid;
        }

        public void Dispose()
        {
            if (Interlocked.Exchange(ref _disposed, 1) != 0) return;
            StopMessageLoop();
            if (_thread != null && _thread != Thread.CurrentThread && _thread.IsAlive)
                _thread.Join(1000);
            LogManager.Log("[KeyboardHook] Disposed");
        }
    }
}
