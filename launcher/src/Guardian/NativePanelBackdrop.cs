using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace CF7Launcher.Guardian
{
    /// <summary>
    /// Legacy WebOverlay modal dim and outside-click barrier.
    /// SceneTransitionBackingForm separately conceals the source while the
    /// transition is waiting for its WebView2 covered acknowledgement.
    ///
    /// 故意不继承 OverlayBase（layered window）：
    /// 普通不透明 Form 让 DWM 按 opaque surface 合成，避免 per-pixel α traversal。
    /// 这是消除 ~15pp iGPU floor 的核心一环。
    ///
    /// 职责：
    /// - 在 panel 态显示一张 pre-composed 截图（Flash 当前帧 + dim 蒙版）作为背景
    /// - 接收 panel 矩形外的 click，转发为 panel_esc（等价 web backdrop click）
    ///
    /// z-order：在 Flash 之上、WebOverlayForm 之下（panel 态序列顺序保证）。
    /// </summary>
    public class NativePanelBackdrop : Form
    {
        #region Win32

        [DllImport("user32.dll")]
        private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter,
            int X, int Y, int cx, int cy, uint uFlags);

        [DllImport("user32.dll")]
        private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        private static readonly IntPtr HWND_TOP = new IntPtr(0);
        private const int SW_HIDE = 0;
        private const uint SWP_NOSIZE = 0x0001;
        private const uint SWP_NOMOVE = 0x0002;
        private const uint SWP_NOACTIVATE = 0x0010;
        private const uint SWP_SHOWWINDOW = 0x0040;
        private const uint SWP_FRAMECHANGED = 0x0020;
        private const uint SWP_NOZORDER = 0x0004;

        private const int WS_EX_TOOLWINDOW = 0x00000080;
        private const int WS_EX_NOACTIVATE = 0x08000000;
        private const int WM_MOUSEACTIVATE = 0x0021;
        private const int MA_NOACTIVATE = 3;

        #endregion

        protected override bool ShowWithoutActivation => true;

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE;
                return cp;
            }
        }

        private Bitmap _composed;
        private Rectangle _composedDrawRect;
        private Rectangle _backdropBounds;
        private bool _isShown;
        private Rectangle? _panelRectClient; // panel 矩形 → backdrop client 坐标，OnMouseDown 用

        internal bool IsShown => _isShown;
        internal int HideCount { get; private set; }

        /// <summary>
        /// panel 矩形外的 click。PanelHostController 订阅 → PostToWeb panel_esc。
        /// </summary>
        public event Action BackdropClickedOutsidePanel;

        public NativePanelBackdrop(Form owner)
        {
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            ShowInTaskbar = false;
            Owner = owner;
            BackColor = Color.Black;
            DoubleBuffered = true;

            // 创建时不可见；SetComposedAndShow 才显示
            this.CreateControl();
            ShowWindow(this.Handle, SW_HIDE);
        }

        /// <summary>
        /// 设置 pre-composed 背景图并显示在 backdropScreen（屏幕坐标）位置。
        /// PanelHostController.DoOpen step 3 调用。
        /// </summary>
        public void SetComposedAndShow(Bitmap composed, Rectangle anchorScreen)
        {
            SetComposedAndShow(composed, anchorScreen, anchorScreen);
        }

        /// <summary>
        /// 设置 pre-composed 背景图并显示在覆盖整个宿主客户区的 backdropScreen 位置，
        /// 将 16:9 暗化截图严格绘制在 anchorScreen 对应的舞台区内，letterbox 边缘由纯黑 BackColor 完全遮蔽（issue #565）。
        /// </summary>
        public void SetComposedAndShow(Bitmap composed, Rectangle backdropScreen, Rectangle anchorScreen)
        {
            if (_composed != null && _composed != composed)
            {
                _composed.Dispose();
            }
            bool sameVisibleBounds = _isShown && _backdropBounds == backdropScreen;
            _composed = composed;
            _composedDrawRect = ResolveComposedDrawRect(backdropScreen, anchorScreen);
            _backdropBounds = backdropScreen;
            _isShown = true;

            uint swpFlags = SWP_NOACTIVATE | SWP_SHOWWINDOW
                | (sameVisibleBounds ? (SWP_NOMOVE | SWP_NOSIZE) : SWP_FRAMECHANGED);
            SetWindowPos(this.Handle, HWND_TOP,
                backdropScreen.X, backdropScreen.Y,
                backdropScreen.Width, backdropScreen.Height,
                swpFlags);
            this.Invalidate();
        }

        /// <summary>
        /// 通知 backdrop panel 矩形位置（屏幕坐标）。OnMouseDown 用此判断 click 是内/外。
        /// 必须在 SetComposedAndShow 之后调用。
        /// </summary>
        public void SetPanelRect(Rectangle panelRectScreen)
        {
            Rectangle origin = _backdropBounds.Width > 0 && _backdropBounds.Height > 0
                ? _backdropBounds
                : this.Bounds;
            _panelRectClient = new Rectangle(
                panelRectScreen.X - origin.X,
                panelRectScreen.Y - origin.Y,
                panelRectScreen.Width,
                panelRectScreen.Height);
        }

        /// <summary>
        /// owner 移动/大小变化时仅重定位 backdrop 自身（不重绘 _composed）。
        /// 由 PanelHostController.OnOwnerLayoutChanged 调用。
        /// SWP_NOZORDER 避免拖窗时高频 z-order 重排抢焦点；不加 SWP_FRAMECHANGED 跳过 NCPAINT。
        /// </summary>
        public void RepositionTo(Rectangle anchorScreen)
        {
            RepositionTo(anchorScreen, anchorScreen);
        }

        public void RepositionTo(Rectangle backdropScreen, Rectangle anchorScreen)
        {
            Rectangle nextDrawRect = ResolveComposedDrawRect(backdropScreen, anchorScreen);
            bool layoutChanged = _composedDrawRect != nextDrawRect
                || _backdropBounds.Width != backdropScreen.Width
                || _backdropBounds.Height != backdropScreen.Height;
            _composedDrawRect = nextDrawRect;
            _backdropBounds = backdropScreen;
            SetWindowPos(this.Handle, IntPtr.Zero,
                backdropScreen.X, backdropScreen.Y,
                backdropScreen.Width, backdropScreen.Height,
                SWP_NOACTIVATE | SWP_NOZORDER);
            if (layoutChanged) this.Invalidate();
        }

        internal void ApplyVisibleBounds(Rectangle backdropScreen, Rectangle anchorScreen)
        {
            _composedDrawRect = ResolveComposedDrawRect(backdropScreen, anchorScreen);
            _backdropBounds = backdropScreen;
            _isShown = true;
            SetWindowPos(this.Handle, IntPtr.Zero,
                backdropScreen.X, backdropScreen.Y,
                backdropScreen.Width, backdropScreen.Height,
                SWP_NOACTIVATE | SWP_SHOWWINDOW);
            this.Invalidate();
        }

        internal static Rectangle ResolveComposedDrawRect(Rectangle backdropScreen, Rectangle anchorScreen)
        {
            if (anchorScreen.Width <= 0 || anchorScreen.Height <= 0)
            {
                return new Rectangle(0, 0, Math.Max(0, backdropScreen.Width), Math.Max(0, backdropScreen.Height));
            }
            return new Rectangle(
                anchorScreen.X - backdropScreen.X,
                anchorScreen.Y - backdropScreen.Y,
                anchorScreen.Width,
                anchorScreen.Height);
        }

        public new void Hide()
        {
            if (_isShown) HideCount++;
            _isShown = false;
            ShowWindow(this.Handle, SW_HIDE);
            if (_composed != null)
            {
                _composed.Dispose();
                _composed = null;
            }
            _composedDrawRect = Rectangle.Empty;
            _backdropBounds = Rectangle.Empty;
            _panelRectClient = null;
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            if (_composed != null)
            {
                Rectangle drawRect = _composedDrawRect.Width > 0 && _composedDrawRect.Height > 0
                    ? _composedDrawRect
                    : new Rectangle(0, 0, _composed.Width, _composed.Height);
                bool coversClient = drawRect.X <= 0
                    && drawRect.Y <= 0
                    && drawRect.Right >= ClientSize.Width
                    && drawRect.Bottom >= ClientSize.Height;
                if (!coversClient)
                {
                    e.Graphics.Clear(BackColor);
                }
                if (drawRect.Width == _composed.Width && drawRect.Height == _composed.Height)
                {
                    e.Graphics.DrawImageUnscaled(_composed, drawRect.X, drawRect.Y);
                }
                else
                {
                    e.Graphics.DrawImage(_composed, drawRect);
                }
            }
            // 否则显示 BackColor=Black 兜底
        }

        protected override void OnPaintBackground(PaintEventArgs e)
        {
            // 抑制默认背景擦除：_composed 全覆盖时无意义；空图时 OnPaint 已绘 Black
            if (_composed == null)
                base.OnPaintBackground(e);
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == WM_MOUSEACTIVATE)
            {
                m.Result = (IntPtr)MA_NOACTIVATE;
                return;
            }
            base.WndProc(ref m);
        }

        protected override void OnMouseDown(MouseEventArgs e)
        {
            if (!ShouldFireOutsidePanelClick(_panelRectClient, e.Location))
            {
                // panel 矩形内的 click 在 z-order 上由 WebOverlay 接（web 在 backdrop 之上）
                // 到这里说明 z-order 错位，记录 + swallow
                LogManager.Log("[Backdrop] click landed inside panel rect — z-order anomaly, swallowed");
                return;
            }

            Action handler = BackdropClickedOutsidePanel;
            if (handler != null)
            {
                try { handler(); }
                catch (Exception ex) { LogManager.Log("[Backdrop] click handler throw: " + ex.Message); }
            }
        }

        /// <summary>
        /// click 路由决策。internal static 便于单测。
        /// 返回 true 表示该 click 应该 fire BackdropClickedOutsidePanel；false 表示在 panel 矩形内（防御性 swallow）。
        ///
        /// 语义：
        /// - panelRectClient == null：尚未 SetPanelRect，视为"全部外部"（fire）。这是 panel 打开早期防御性默认
        /// - panelRectClient 已设 + clickPt 在内：z-order 错位，swallow
        /// - panelRectClient 已设 + clickPt 在外：正常外部 click，fire
        /// </summary>
        internal static bool ShouldFireOutsidePanelClick(Rectangle? panelRectClient, Point clickClientPt)
        {
            if (!panelRectClient.HasValue) return true;
            return !panelRectClient.Value.Contains(clickClientPt);
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                if (_composed != null) { _composed.Dispose(); _composed = null; }
            }
            base.Dispose(disposing);
        }
    }
}
