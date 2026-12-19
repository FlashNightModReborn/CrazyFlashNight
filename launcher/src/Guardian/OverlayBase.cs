using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using CF7Launcher.Diagnostic;
using CF7Launcher.Guardian.Hud;

namespace CF7Launcher.Guardian
{
    /// <summary>
    /// 逐像素 Alpha Layered Window 覆盖层抽象基类。
    ///
    /// 提供：
    /// - Win32 P/Invoke 声明（UpdateLayeredWindow、ShowWindow、SetWindowPos 等）
    /// - CreateParams（WS_EX_LAYERED | TOOLWINDOW | NOACTIVATE，可选 WS_EX_TRANSPARENT）
    /// - WndProc HTTRANSPARENT（仅 IsClickThrough 时启用）
    /// - 会话显隐跟随（owner、已登记的编辑器前台、最小化）
    /// - CommitBitmap() 统一提交
    /// - ShowOverlay / HideOverlay / DismissOverlay 三分法
    ///
    /// 子类只需实现渲染逻辑（PaintLayered），无需关心 Win32 基础设施。
    /// </summary>
    public abstract class OverlayBase : Form
    {
        #region Win32

        [DllImport("user32.dll")]
        protected static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll", ExactSpelling = true, SetLastError = true)]
        protected static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter,
            int X, int Y, int cx, int cy, uint uFlags);

        [DllImport("user32.dll")]
        private static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        private static extern bool IsChild(IntPtr parent, IntPtr child);

        [DllImport("user32.dll", ExactSpelling = true, SetLastError = true)]
        private static extern bool UpdateLayeredWindow(IntPtr hwnd, IntPtr hdcDst,
            ref POINT pptDst, ref SIZE psize, IntPtr hdcSrc,
            ref POINT pptSrc, uint crKey, ref BLENDFUNCTION pblend, uint dwFlags);

        [DllImport("gdi32.dll", ExactSpelling = true, SetLastError = true)]
        private static extern IntPtr CreateCompatibleDC(IntPtr hdc);

        [DllImport("gdi32.dll", ExactSpelling = true)]
        private static extern IntPtr SelectObject(IntPtr hdc, IntPtr hObj);

        [DllImport("gdi32.dll", ExactSpelling = true, SetLastError = true)]
        private static extern bool DeleteObject(IntPtr hObj);

        [DllImport("gdi32.dll", ExactSpelling = true, SetLastError = true)]
        private static extern bool DeleteDC(IntPtr hdc);

        [StructLayout(LayoutKind.Sequential)]
        protected struct POINT { public int x, y; }

        [StructLayout(LayoutKind.Sequential)]
        protected struct SIZE { public int cx, cy; }

        [StructLayout(LayoutKind.Sequential, Pack = 1)]
        private struct BLENDFUNCTION
        {
            public byte BlendOp;
            public byte BlendFlags;
            public byte SourceConstantAlpha;
            public byte AlphaFormat;
        }

        protected const int SW_SHOWNOACTIVATE = 4;
        protected const int SW_HIDE = 0;
        protected static readonly IntPtr HWND_TOP = new IntPtr(0);
        protected const uint SWP_NOMOVE = 0x0002;
        protected const uint SWP_NOSIZE = 0x0001;
        protected const uint SWP_NOACTIVATE = 0x0010;
        protected const uint SWP_SHOWWINDOW = 0x0040;
        private const uint SWP_NOOWNERZORDER = 0x0200;
        private const byte AC_SRC_OVER = 0x00;
        private const byte AC_SRC_ALPHA = 0x01;
        private const uint ULW_ALPHA = 0x02;

        protected const int WS_EX_TOOLWINDOW = 0x00000080;
        protected const int WS_EX_NOACTIVATE = 0x08000000;
        protected const int WS_EX_LAYERED = 0x00080000;
        protected const int WS_EX_TRANSPARENT = 0x00000020;
        protected const int WM_NCHITTEST = 0x0084;
        protected const int WM_DPICHANGED = 0x02E0;
        protected const int HTTRANSPARENT = -1;

        #endregion

        protected readonly Form _owner;
        protected readonly Control _anchor;
        protected readonly FlashCoordinateMapper _mapper;
        protected bool _shown;
        protected bool _ownerVisible;
        internal event Action PresentationChanged;

        protected void NotifyPresentationChanged() { PresentationChanged?.Invoke(); }

        // Only reorder an already-presented owned surface. Never show, activate,
        // move or resize it, and retain the existing foreground/owner gate.
        internal bool RestoreRelativeOrder(IntPtr predecessor)
        {
            IntPtr handle;
            if (!_shown || !CanShowOverlayNow || !TryGetExistingHandle(out handle)) return false;
            return SetWindowPos(handle, predecessor, 0, 0, 0, 0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER);
        }
        private EventHandler _ownerMoveHandler;
        private EventHandler _ownerResizeHandler;
        private bool _ownerWasMinimized;
        private EventHandler _ownerActivatedHandler;
        private EventHandler _ownerDeactivateHandler;
        private readonly Action<bool> _appActivationChanged;
        private EventHandler _anchorResizeHandler;
        private LayeredWindowCommitObserverSlot _commitObservation;

        /// <summary>
        /// 是否点击穿透。默认 true（HitNumber 等纯展示层）。
        /// NativeHudOverlay 需返回 false 以接收鼠标事件。
        /// </summary>
        protected virtual bool IsClickThrough { get { return true; } }

        /// <summary>
        /// 当前是否允许把 overlay 实际显示出来。默认仍严格跟随 owner 的
        /// Activated/Deactivated 状态；需要识别嵌入子窗口前台的 overlay 可覆写，
        /// 但必须保持外部前台时为 false。
        /// </summary>
        protected virtual bool CanShowOverlayNow { get { return _ownerVisible; } }

        /// <summary>
        /// owner 失活时是否跳过"隐藏"三件事（_ownerVisible=false / HideOverlay /
        /// OnOwnerBecameHidden）。默认 false＝既有行为。
        ///
        /// 只给"本会话自己的输入浮窗顶替了 owner 前台"这一种情形用：对话插话输入框
        /// 是独立顶层窗（要拿 IME），激活它必然让 GuardianForm 失活；若照常隐藏，
        /// 玩家一打字对话面板就没了。判定必须严格——只有白名单窗口是前台才返回 true，
        /// 其他任何窗口（切到别的程序）仍按原逻辑隐藏。
        /// </summary>
        protected virtual bool ShouldKeepPresentedOnOwnerDeactivate { get { return false; } }

        /// <summary>测试观测：owner 可见性（失活是否被跳过）。</summary>
        internal bool OwnerVisibleForTest { get { return _ownerVisible; } }

        /// <summary>测试观测：_shown 标记（HideOverlay 不改它）。</summary>
        internal bool ShownForTest { get { return _shown; } }

        /// <summary>
        /// Installs a structured commit observer. Passing null restores the unobserved fast path.
        /// </summary>
        internal void SetCommitObserver(ILayeredWindowCommitObserver observer)
        {
            _commitObservation.Set(observer);
        }

        private bool TryGetExistingHandle(out IntPtr handle)
        {
            handle = IntPtr.Zero;
            try
            {
                if (this.IsDisposed || this.Disposing || !this.IsHandleCreated) return false;
                handle = this.Handle;
                return handle != IntPtr.Zero;
            }
            catch
            {
                return false;
            }
        }

        protected OverlayBase(Form owner, Control anchor, float stageW, float stageH)
        {
            _owner = owner;
            _anchor = anchor;
            _mapper = new FlashCoordinateMapper(anchor, stageW, stageH);
            _shown = false;
            _ownerWasMinimized = owner.WindowState == FormWindowState.Minimized;
            _ownerVisible = !_ownerWasMinimized;

            this.FormBorderStyle = FormBorderStyle.None;
            this.ShowInTaskbar = false;
            this.StartPosition = FormStartPosition.Manual;
            this.AutoScaleMode = AutoScaleMode.None;
            this.Owner = owner;

            CreateHandle();

            // 位置跟踪
            _ownerMoveHandler = delegate { SafeOnPositionChanged(); };
            _ownerResizeHandler = delegate
            {
                SafeOnPositionChanged();
                bool wasMinimized = _ownerWasMinimized;
                _ownerWasMinimized = owner.WindowState == FormWindowState.Minimized;
                if (_ownerWasMinimized)
                    HideForInactiveSession();
                else if (wasMinimized && !_ownerVisible && IsCurrentOwnerPresentationForeground())
                {
                    // Restore can arrive after Activated. Only an actual owner/approved
                    // editor foreground may resume presentation; geometry alone cannot.
                    OnOwnerActivated();
                }
            };
            _anchorResizeHandler = delegate { SafeOnPositionChanged(); };
            owner.Move += _ownerMoveHandler;
            owner.Resize += _ownerResizeHandler;
            anchor.Resize += _anchorResizeHandler;
            anchor.LocationChanged += _anchorResizeHandler;

            // Owner 可见性跟踪
            _ownerActivatedHandler = delegate { OnOwnerActivated(); };
            _ownerDeactivateHandler = delegate { OnOwnerDeactivated(); };
            owner.Activated += _ownerActivatedHandler;
            owner.Deactivate += _ownerDeactivateHandler;
            if (owner is GuardianForm guardian)
            {
                _appActivationChanged = active =>
                {
                    if (!active && _ownerVisible) HideForInactiveSession();
                };
                guardian.AppActivationChanged += _appActivationChanged;
            }
        }

        protected override bool ShowWithoutActivation => true;

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_LAYERED;
                if (IsClickThrough)
                    cp.ExStyle |= WS_EX_TRANSPARENT;
                return cp;
            }
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == WM_DPICHANGED)
            {
                OnPositionChanged();
            }

            if (IsClickThrough && m.Msg == WM_NCHITTEST)
            {
                m.Result = (IntPtr)HTTRANSPARENT;
                return;
            }
            base.WndProc(ref m);
        }

        #region Owner 跟随

        private bool IsCurrentOwnerPresentationForeground()
        {
            if (_owner.IsDisposed || !_owner.IsHandleCreated) return false;
            if (ShouldKeepPresentedOnOwnerDeactivate) return true;
            IntPtr foreground = GetForegroundWindow();
            return foreground != IntPtr.Zero &&
                (foreground == _owner.Handle || IsChild(_owner.Handle, foreground));
        }

        private void OnOwnerActivated()
        {
            if (this.IsDisposed || this.Disposing) return;
            if (_owner.WindowState == FormWindowState.Minimized)
            {
                HideForInactiveSession();
                return;
            }
            bool visibilityChanged = !_ownerVisible;
            _ownerVisible = true;
            if (visibilityChanged)
            {
                try
                {
                    OnOwnerVisibilityChanged(true);
                }
                catch (Exception ex)
                {
                    LogVisibilityHookFailure("activate", ex);
                }
            }
            if (_shown && CanShowOverlayNow)
            {
                IntPtr handle;
                if (!TryGetExistingHandle(out handle)) return;
                ShowWindow(handle, SW_SHOWNOACTIVATE);
                OnOwnerBecameVisible();
                NotifyPresentationChanged();
            }
            TraceFocusLifecycle("owner_activate");
        }

        private void OnOwnerDeactivated()
        {
            HandleOwnerDeactivated();
        }

        internal void RestoreForNonModalForeground()
        {
            if (!_ownerVisible && !IsDisposed && !Disposing && ShouldKeepPresentedOnOwnerDeactivate)
                OnOwnerActivated();
        }

        /// <summary>
        /// 对当前 owner 失活状态应用会话显示规则。
        /// </summary>
        internal void HandleOwnerDeactivated()
        {
            if (this.IsDisposed || this.Disposing) return;
            if (ShouldKeepPresentedOnOwnerDeactivate)
            {
                TraceFocusLifecycle("owner_deactivate_kept");
                return;
            }
            HideForInactiveSession();
        }

        private void HideForInactiveSession()
        {
            if (IsDisposed || Disposing) return;
            bool visibilityChanged = _ownerVisible;
            _ownerVisible = false;
            if (visibilityChanged)
            {
                try
                {
                    OnOwnerVisibilityChanged(false);
                }
                catch (Exception ex)
                {
                    LogVisibilityHookFailure("deactivate", ex);
                }
            }
            if (_shown)
                HideOverlay();
            if (!this.IsDisposed && !this.Disposing)
                OnOwnerBecameHidden();
            TraceFocusLifecycle("owner_deactivate");
        }

        private static void LogVisibilityHookFailure(string transition, Exception ex)
        {
            try
            {
                LogManager.Log(
                    "[OverlayBase] owner visibility hook failed during " +
                    transition + ": " + ex.Message);
            }
            catch
            {
            }
        }

        /// <summary>
        /// Owner visibility transition hook that fires even when this overlay
        /// has not committed content yet. Most overlays only need the legacy
        /// BecameVisible/BecameHidden hooks; asynchronous surfaces can use this
        /// hook to stop hidden work and resume a publish that arrived while the
        /// owner was inactive.
        /// </summary>
        protected virtual void OnOwnerVisibilityChanged(bool ownerVisible) { }

        /// <summary>Owner 回到前台时调用。子类可 override 以触发重绘。</summary>
        protected virtual void OnOwnerBecameVisible() { }

        /// <summary>Owner 离开前台时调用。</summary>
        protected virtual void OnOwnerBecameHidden() { }

        #endregion

        #region Show / Hide / Dismiss 三分法

        /// <summary>
        /// 显示 overlay：标记 _shown + 实际显示 + 置顶（HWND_TOP）。
        /// </summary>
        protected void ShowOverlay()
        {
            _shown = true;
            if (CanShowOverlayNow)
            {
                IntPtr handle;
                if (!TryGetExistingHandle(out handle)) return;
                ShowWindow(handle, SW_SHOWNOACTIVATE);
                SetWindowPos(handle, HWND_TOP, 0, 0, 0, 0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
            }
            TraceFocusLifecycle("show");
            NotifyPresentationChanged();
        }

        /// <summary>
        /// 显示 overlay 并插在 insertAfter 之**后**（视觉上即 insertAfter 在本窗口之上）。
        ///
        /// MSDN SetWindowPos: hWndInsertAfter 是 "A handle to the window to precede the positioned window
        /// in the Z order."——即调用后 z-order 上 [insertAfter] 在前/在上、[本窗口] 紧跟其后。
        /// 名字 "Below" 指的就是本窗口被放在 insertAfter 之下。
        ///
        /// 用例：NativeHud 需要位于 HitNumber/Cursor 之下，不能用 HWND_TOP（会浮到这两层之上）。
        ///   ShowOverlayBelow(hitNumberOverlay.Handle)
        /// 之后 z-order：HitNumber → NativeHud → ...
        ///
        /// 特殊取值：HWND_TOP=(IntPtr)0 → 等同 ShowOverlay；HWND_BOTTOM=(IntPtr)1 → 沉到底。
        /// </summary>
        protected void ShowOverlayBelow(IntPtr insertAfter)
        {
            _shown = true;
            if (CanShowOverlayNow)
            {
                IntPtr handle;
                if (!TryGetExistingHandle(out handle)) return;
                ShowWindow(handle, SW_SHOWNOACTIVATE);
                SetWindowPos(handle, insertAfter, 0, 0, 0, 0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
            }
            TraceFocusLifecycle("show_below");
            NotifyPresentationChanged();
        }

        /// <summary>
        /// 临时隐藏：仅隐藏窗口，保留 _shown。
        /// 用于 owner 失焦时临时隐藏，回焦后可通过 _shown 恢复。
        /// </summary>
        protected void HideOverlay()
        {
            IntPtr handle;
            if (!TryGetExistingHandle(out handle)) return;
            ShowWindow(handle, SW_HIDE);
            TraceFocusLifecycle("hide");
            // 注意：不改 _shown
        }

        /// <summary>
        /// 永久隐藏：清除 _shown + 隐藏窗口。
        /// 用于内容过期/reset 时，防止回焦误恢复。
        /// </summary>
        protected void DismissOverlay()
        {
            _shown = false;
            IntPtr handle;
            if (!TryGetExistingHandle(out handle)) return;
            ShowWindow(handle, SW_HIDE);
            TraceFocusLifecycle("dismiss");
        }

        private string _lastFocusLifecycle;
        private void TraceFocusLifecycle(string reason)
        {
            if (!CF7Launcher.Diagnostic.FocusTrace.Enabled || !(this is NativeHudOverlay)) return;
            IntPtr handle;
            if (!TryGetExistingHandle(out handle)) return;
            try
            {
                bool visible = CF7Launcher.Diagnostic.FocusWindowSnapshot.IsWindowVisible(handle);
                string key = reason + ":" + _shown + ":" + _ownerVisible + ":" + visible;
                if (key == _lastFocusLifecycle && reason == "dismiss") return;
                _lastFocusLifecycle = key;
                CF7Launcher.Diagnostic.FocusTrace.Record("hud.lifecycle", new {
                    reason, shown = _shown, ownerVisible = _ownerVisible, canShow = CanShowOverlayNow,
                    visible, window = CF7Launcher.Diagnostic.FocusWindowSnapshot.Describe(handle),
                    windows = CF7Launcher.Diagnostic.FocusWindowSnapshot.At(Cursor.Position) });
            }
            catch { /* 生命周期结束时，诊断不能重新创建窗口或阻断关闭。 */ }
        }

        #endregion

        #region 工具方法

        /// <summary>
        /// 获取 anchor 控件在屏幕上的原点坐标。封装 try-catch。
        /// </summary>
        protected bool GetAnchorScreenOrigin(out Point origin)
        {
            try
            {
                origin = _anchor.PointToScreen(Point.Empty);
                return true;
            }
            catch
            {
                origin = Point.Empty;
                return false;
            }
        }

        /// <summary>
        /// P2-3 perf：ULW 首帧预提交。在玩家可见之前提交一次 1×1 透明位图，让 DWM 把窗口
        /// 加入合成树 + per-pixel α 路径建立，避免第一次真实 commit 时叠加冷启动开销。
        /// 调用时机：handle 已创建即可，无需 ready 状态。1×1 位图不会闪烁。
        /// </summary>
        public void PreCommitTransparent()
        {
            IntPtr handle;
            if (!TryGetExistingHandle(out handle)) return;
            try
            {
                using (Bitmap warm = new Bitmap(1, 1, PixelFormat.Format32bppPArgb))
                {
                    warm.SetPixel(0, 0, Color.FromArgb(0, 0, 0, 0));
                    CommitBitmap(warm, 0, 0, 0);
                }
            }
            catch (Exception ex) { LogManager.Log("[OverlayBase] PreCommitTransparent failed: " + ex.Message); }
        }

        /// <summary>
        /// 将 GDI+ Bitmap 提交到屏幕（UpdateLayeredWindow）。
        /// 保留既有 protected/void API；未安装 observer 时走无 result 分配、无额外计时的快路径。
        /// </summary>
        protected void CommitBitmap(Bitmap bmp, int screenX, int screenY, byte globalAlpha)
        {
            if (_commitObservation.IsEnabled)
            {
                CommitBitmapObserved(bmp, screenX, screenY, globalAlpha);
                return;
            }

            IntPtr handle;
            if (!TryGetExistingHandle(out handle) || bmp == null) return;

            IntPtr memoryDc = IntPtr.Zero;
            IntPtr bitmapHandle = IntPtr.Zero;
            IntPtr previousObject = IntPtr.Zero;
            bool selected = false;
            bool restored = false;
            bool bitmapDeleted = false;
            bool memoryDcDeleted = false;
            NativeHudOverlay focusHud = CF7Launcher.Diagnostic.FocusTrace.Enabled ? this as NativeHudOverlay : null;
            long focusPaintGeneration = focusHud == null ? 0 : focusHud.FocusPaintGeneration;
            long focusPlacementGeneration = focusHud == null ? 0 : focusHud.FocusPlacementGeneration;
            long focusStarted = focusHud == null ? 0 : System.Diagnostics.Stopwatch.GetTimestamp();
            long focusUpdateTicks = 0;
            bool focusUpdated = false;
            int focusNativeError = 0;
            int focusWidth = 0, focusHeight = 0;
            LayeredWindowCommitError focusError = LayeredWindowCommitError.UnexpectedFailure;
            try
            {
                if (focusHud != null) focusError = LayeredWindowCommitError.CompatibleDcCreateFailed;
                memoryDc = CreateCompatibleDC(IntPtr.Zero);
                if (memoryDc == IntPtr.Zero)
                {
                    if (focusHud != null) focusNativeError = Marshal.GetLastWin32Error();
                    return;
                }
                if (focusHud != null) focusError = LayeredWindowCommitError.BitmapHandleCreateFailed;
                bitmapHandle = bmp.GetHbitmap(Color.FromArgb(0));
                if (bitmapHandle == IntPtr.Zero) return;
                if (focusHud != null) focusError = LayeredWindowCommitError.BitmapSelectFailed;
                previousObject = SelectObject(memoryDc, bitmapHandle);
                if (previousObject == IntPtr.Zero || previousObject == new IntPtr(-1))
                {
                    // 原 SelectObject 声明不捕获 last error，不能读取旧错误冒充本次错误。
                    return;
                }
                selected = true;

                POINT ptDst = new POINT { x = screenX, y = screenY };
                SIZE sz = new SIZE { cx = bmp.Width, cy = bmp.Height };
                if (focusHud != null) { focusWidth = sz.cx; focusHeight = sz.cy; }
                POINT ptSrc = new POINT { x = 0, y = 0 };
                BLENDFUNCTION blend = new BLENDFUNCTION
                {
                    BlendOp = AC_SRC_OVER,
                    BlendFlags = 0,
                    SourceConstantAlpha = globalAlpha,
                    AlphaFormat = AC_SRC_ALPHA
                };

                // Existing diagnostic probe is internally gated when disabled.
                long ulwStart = UlwCommitMonitor.StartTick();
                long focusUpdateStarted = focusHud == null ? 0 : System.Diagnostics.Stopwatch.GetTimestamp();
                if (focusHud != null) focusError = LayeredWindowCommitError.UpdateLayeredWindowFailed;
                bool updated = UpdateLayeredWindow(handle, IntPtr.Zero,
                    ref ptDst, ref sz, memoryDc, ref ptSrc, 0, ref blend, ULW_ALPHA);
                if (focusHud != null)
                {
                    focusNativeError = updated ? 0 : Marshal.GetLastWin32Error();
                    focusUpdated = updated;
                    focusUpdateTicks = System.Diagnostics.Stopwatch.GetTimestamp() - focusUpdateStarted;
                    if (updated) focusError = LayeredWindowCommitError.None;
                }
                UlwCommitMonitor.RecordCommit(ulwStart);
            }
            finally
            {
                if (selected)
                {
                    IntPtr restoreResult = SelectObject(memoryDc, previousObject);
                    restored = restoreResult != IntPtr.Zero &&
                        restoreResult != new IntPtr(-1);
                }

                // Never delete a bitmap while it may still be selected into a live DC.
                if (bitmapHandle != IntPtr.Zero && (!selected || restored))
                    bitmapDeleted = DeleteObject(bitmapHandle);

                if (memoryDc != IntPtr.Zero)
                    memoryDcDeleted = DeleteDC(memoryDc);

                // A failed restore is recoverable once its owning DC has been destroyed.
                if (bitmapHandle != IntPtr.Zero &&
                    !bitmapDeleted &&
                    (restored || !selected || memoryDcDeleted))
                {
                    DeleteObject(bitmapHandle);
                }
                if (focusHud != null)
                {
                    try
                    {
                        focusHud.ObserveFocusBitmapCommit(new LayeredWindowCommitResult(
                            focusUpdated, screenX, screenY, focusWidth, focusHeight, globalAlpha,
                            System.Diagnostics.Stopwatch.GetTimestamp() - focusStarted, focusUpdateTicks,
                            focusError, focusNativeError, null, null), focusPaintGeneration, focusPlacementGeneration);
                    }
                    catch { /* 观察不能影响原提交或资源清理。 */ }
                }
            }
        }

        /// <summary>
        /// NativeHud/qualification-only structured path. Other overlays do not pay its
        /// Stopwatch/result-allocation cost unless they explicitly install an observer.
        /// </summary>
        internal LayeredWindowCommitResult CommitBitmapObserved(
            Bitmap bmp,
            int screenX,
            int screenY,
            byte globalAlpha)
        {
            IntPtr handle;
            TryGetExistingHandle(out handle);
            NativeHudOverlay focusHud = CF7Launcher.Diagnostic.FocusTrace.Enabled ? this as NativeHudOverlay : null;
            long focusPaintGeneration = focusHud == null ? 0 : focusHud.FocusPaintGeneration;
            long focusPlacementGeneration = focusHud == null ? 0 : focusHud.FocusPlacementGeneration;
            LayeredWindowCommitResult result = LayeredWindowCommitExecutor.Execute(
                handle,
                bmp,
                screenX,
                screenY,
                globalAlpha,
                Win32LayeredWindowCommitNativeApi.Instance);
            _commitObservation.Publish(result);
            if (focusHud != null)
            {
                try { focusHud.ObserveFocusBitmapCommit(result, focusPaintGeneration, focusPlacementGeneration); } catch { }
            }

            if (!result.Succeeded)
            {
                LogManager.Log(
                    "[OverlayBase] CommitBitmap failed: " +
                    result.ErrorValue +
                    " nativeError=" + result.NativeErrorCode +
                    " message=" + result.ErrorMessage +
                    (string.IsNullOrEmpty(result.CleanupError)
                        ? ""
                        : " cleanup=" + result.CleanupError));
            }
            return result;
        }

        /// <summary>
        /// PlayerInfo split-surface fast path for a caller-owned top-down
        /// PArgb DIB that remains selected into a reusable memory DC.
        /// </summary>
        private protected LayeredWindowCommitResult CommitPreparedDibObserved(
            IntPtr sourceDc,
            int width,
            int height,
            int screenX,
            int screenY,
            byte globalAlpha)
        {
            IntPtr handle;
            TryGetExistingHandle(out handle);
            LayeredWindowCommitResult result =
                LayeredWindowCommitExecutor.ExecutePrepared(
                    handle,
                    sourceDc,
                    width,
                    height,
                    screenX,
                    screenY,
                    globalAlpha,
                    Win32LayeredWindowCommitNativeApi.Instance);
            _commitObservation.Publish(result);

            if (!result.Succeeded)
            {
                LogManager.Log(
                    "[OverlayBase] prepared DIB commit failed: " +
                    result.ErrorValue +
                    " nativeError=" + result.NativeErrorCode +
                    " message=" + result.ErrorMessage);
            }
            return result;
        }

        /// <summary>
        /// Hot-path commit for a caller-owned top-down PArgb DIB that remains selected
        /// into a reusable memory DC. Unlike CommitBitmap this creates no HBITMAP/DC per
        /// frame. Qualification observers still receive the structured transaction.
        /// </summary>
        protected void CommitPreparedDib(
            IntPtr sourceDc,
            int width,
            int height,
            int screenX,
            int screenY,
            byte globalAlpha)
        {
            if (_commitObservation.IsEnabled)
            {
                CommitPreparedDibObserved(
                    sourceDc,
                    width,
                    height,
                    screenX,
                    screenY,
                    globalAlpha);
                return;
            }

            IntPtr handle;
            if (!TryGetExistingHandle(out handle) ||
                sourceDc == IntPtr.Zero ||
                width <= 0 ||
                height <= 0)
            {
                return;
            }

            POINT destination = new POINT { x = screenX, y = screenY };
            SIZE size = new SIZE { cx = width, cy = height };
            POINT source = new POINT { x = 0, y = 0 };
            BLENDFUNCTION blend = new BLENDFUNCTION
            {
                BlendOp = AC_SRC_OVER,
                BlendFlags = 0,
                SourceConstantAlpha = globalAlpha,
                AlphaFormat = AC_SRC_ALPHA
            };
            long monitorStarted = UlwCommitMonitor.StartTick();
            try
            {
                UpdateLayeredWindow(
                    handle,
                    IntPtr.Zero,
                    ref destination,
                    ref size,
                    sourceDc,
                    ref source,
                    0,
                    ref blend,
                    ULW_ALPHA);
            }
            finally
            {
                UlwCommitMonitor.RecordCommit(monitorStarted);
            }
        }

        #endregion

        /// <summary>
        /// Owner 移动/缩放或 anchor 缩放时调用。子类应 override 以重新定位和重绘。
        /// </summary>
        protected virtual void OnPositionChanged() { }

        public void RequestPositionSync()
        {
            if (this.IsDisposed || this.Disposing) return;
            SafeOnPositionChanged();
        }

        private void SafeOnPositionChanged()
        {
            if (this.IsDisposed || this.Disposing) return;
            try { OnPositionChanged(); }
            catch (ObjectDisposedException) { }
            catch (InvalidOperationException ex)
            {
                LogManager.Log("[OverlayBase] position sync ignored: " + ex.Message);
            }
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                try { if (_owner != null && _ownerMoveHandler != null) _owner.Move -= _ownerMoveHandler; } catch { }
                try { if (_owner != null && _ownerResizeHandler != null) _owner.Resize -= _ownerResizeHandler; } catch { }
                try { if (_owner != null && _ownerActivatedHandler != null) _owner.Activated -= _ownerActivatedHandler; } catch { }
                try { if (_owner != null && _ownerDeactivateHandler != null) _owner.Deactivate -= _ownerDeactivateHandler; } catch { }
                if (_owner is GuardianForm guardian && _appActivationChanged != null)
                    guardian.AppActivationChanged -= _appActivationChanged;
                try { if (_anchor != null && _anchorResizeHandler != null) _anchor.Resize -= _anchorResizeHandler; } catch { }
                try { if (_anchor != null && _anchorResizeHandler != null) _anchor.LocationChanged -= _anchorResizeHandler; } catch { }
            }
            base.Dispose(disposing);
        }
    }
}
