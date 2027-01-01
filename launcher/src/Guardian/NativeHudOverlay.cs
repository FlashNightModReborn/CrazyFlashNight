using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Linq;
using System.Windows.Forms;
using CF7Launcher.Guardian.Hud;
using CF7Launcher.Diagnostic;
using CF7Launcher.Guardian.WorldCompositor;

namespace CF7Launcher.Guardian
{
    /// <summary>
    /// 原生 HUD 容器。承载 NotchWidget / ToastWidget / 各 Status widget。
    ///
    /// 关键设计（与 WebView2 layered overlay 对比）：
    /// - 动态 bounds：窗口大小 = 所有 Visible widget 的 ScreenBounds union（+padding）；空 → SW_HIDE
    /// - request-frame：仅在有 widget WantsAnimationTick 时启 16ms timer；tick 只推进状态，不无条件重绘
    /// - 单帧重绘：RepaintRequested / BoundsOrVisibilityChanged 触发提交，避免动画 timer 空转全量 Commit
    /// - DWM α 成本：只占被 widget 实际覆盖的矩形，避免全屏 layered window 的 per-pixel α traversal
    ///
    /// Phase 1 范围：
    /// - 实现 widget 容器、bounds union、request-frame timer、UiData 派发与 WM_NCHITTEST 路由
    /// - INotchSink/IToastSink 接口签名先 silent no-op（Phase 3 由 NotchWidget/ToastWidget 接管）
    /// </summary>
    public partial class NativeHudOverlay : OverlayBase, INotchSink, IToastSink, IStageObjectiveSink
    {
        internal Action<double, double, int, int> RenderTimingObserver;
        protected override bool IsClickThrough { get { return false; } }

        protected override bool CanShowOverlayNow
        {
            get { return !PresentationRetired && _sharedPresentation == null && (base.CanShowOverlayNow || IsOwnerSessionForeground()); }
        }

        /// <summary>
        /// 修改器及插话输入窗口的前台探测，由宿主注册
        /// （仅当已注册的非模态输入窗持有系统前台时为 true）。默认 null＝不生效。
        /// </summary>
        internal Func<bool> NonModalInputForegroundProbe;

        /// <summary>
        /// 输入浮窗顶替前台时跳过 owner 失活的隐藏（P0.5）：对话面板必须留在屏幕上，
        /// 玩家才能在打字时看见自己插话的上下文。判据只认注册的输入窗，别的窗口
        /// 成为前台时 IsNonModalInputForeground 返回 false → 走原有隐藏逻辑。
        /// </summary>
        protected override bool ShouldKeepPresentedOnOwnerDeactivate
        {
            get { return IsNonModalInputForeground(); }
        }

        /// <summary>读取注册探针；未注册/异常一律按"不是输入窗前台"处理（fail-closed 到原行为）。</summary>
        internal bool IsNonModalInputForeground()
        {
            try
            {
                Func<bool> probe = NonModalInputForegroundProbe;
                return probe != null && probe();
            }
            catch { return false; }
        }

        protected virtual bool IsOwnerSessionForeground()
        {
            try
            {
                IntPtr ownerHwnd = _owner != null && _owner.IsHandleCreated
                    ? _owner.Handle : IntPtr.Zero;
                return WebOverlayForm.IsDesktopCursorSessionForeground(ownerHwnd);
            }
            catch { return false; }
        }

        private readonly List<INativeHudWidget> _widgets = new List<INativeHudWidget>();
        private readonly HashSet<INativeHudWidget> _tooltipBandWidgets = new HashSet<INativeHudWidget>();
        private readonly object _widgetsLock = new object();
        // IUiDataConsumer widget 计数：HandleUiData fast path 检查，无 consumer 直接早 return
        // 避免 Phase 1 无 widget 时 socket 高频 UiData 流污染 perf baseline（解析 + lock + BeginInvoke 全部跳过）
        private volatile int _uiDataConsumerCount;
        // IUiDataLegacyConsumer widget 计数：legacy（task/announce/...）入口同样走 fast path
        private volatile int _uiDataLegacyConsumerCount;
        // 已订阅的 legacy type 名集合（小写）。HandleUiData 用其门控：FrameTask 每帧推 combo|...，
        // 但 NotchToolbar/Currency/QuestNotice 都不订阅 combo → 整包早 return，不再 BeginInvoke。
        // 写时 lock _widgetsLock；读 HandleUiData 仅用于 Contains 命中检测，DCAS 风险可接受
        // （wait-and-go：若 widget 注册期间错过几帧 legacy 包，下一帧补到，不影响 task/announce 这种瞬时通知语义）
        private readonly HashSet<string> _registeredLegacyTypes = new HashSet<string>(StringComparer.Ordinal);
        // INotchNoticeConsumer 计数 + category 门控，与 legacy 同形式。
        // socket worker 每次 N 前缀都会调 AddNotice；无 widget 订阅时整条早 return，不污染 UI 线程。
        private volatile int _notchNoticeConsumerCount;
        private readonly HashSet<string> _registeredNoticeCategories = new HashSet<string>(StringComparer.Ordinal);

        private readonly Dictionary<string, string> _uiDataSnapshot = new Dictionary<string, string>();
        private readonly object _uiDataLock = new object();

        // ToastWidget 引用：AddWidget 时自动捕获，IToastSink.AddMessage / SetReady 路由到此
        private ToastWidget _toastWidget;

        // NotchWidget 引用：AddWidget 时自动捕获，INotchSink.AddNotice/SetStatusItem/ClearStatusItem 路由到此
        private NotchWidget _notchWidget;
        private NotchInfoRowsWidget _notchInfoRowsWidget;
        private StageHubWidget _stageHubWidget;
        private int _suspendedAtMs;

        // 右侧条件槽只在这里做一次优先级仲裁；两个 widget 只消费同一个封闭 owner 投影。
        private RightContextWidget _rightContextWidget;
        private SafeExitPanelWidget _safeExitPanelWidget;
        private RightContextSlotOwner _rightContextSlotOwner = RightContextSlotOwner.Hidden;

        private Bitmap _composedBitmap;
        private int _composedW;
        private int _composedH;
        private readonly List<Rectangle> _dirtyRectangles = new List<Rectangle>();
        private INativeHudWidget _exclusiveFocusDamage;
        private bool _fullRepaint = true;
        private bool _partialRepaintEnabled;

        // Opt in only for the shared main HUD. Geometry/backend/lifecycle changes
        // still rebuild the complete bitmap; the legacy presentation stays full.
        [System.ComponentModel.DesignerSerializationVisibility(System.ComponentModel.DesignerSerializationVisibility.Hidden)]
        internal bool PartialRepaintEnabled
        {
            get { return _partialRepaintEnabled; }
            set { _partialRepaintEnabled = value; InvalidateWholeBitmap(); }
        }
        internal long DeckPaintEntries { get; private set; }
        internal int LastPaintedWidgetCount { get; private set; }
        internal long LastPaintedPixels { get; private set; }

        private Timer _animTick;
        private Timer _renderCoalesceTimer;
        private bool _renderPending;
        private readonly bool _postFocusUpdates =
            Environment.GetEnvironmentVariable("CF7_HUD_FOCUS_DISPATCH") != "timer";
        private bool _authorityPosted;
        private bool _authorityPending;
        internal Action<string, int> DispatchObserver;
        private int _lastCommitTick;
        private const int RENDER_MIN_INTERVAL_MS = 33;
        private const int ANIM_TICK_MAX_DELTA_MS = 50;
        private int _padding = 6;
        private bool _suspendedForPanel;
        private bool _ready;
        private bool _hudRetired;
        // Only committed shutdown is terminal. A cancelled exit must leave the HUD live.
        private bool PresentationRetired => _hudRetired || GuardianLifecycle.IsShuttingDown;
        private bool CanRenderHud => _ready && !PresentationRetired && !FrontDoorVisible && !_suspendedForPanel;
        private readonly bool _presentationEnabled;
        private readonly bool _requireVisibleGamePanel;
        private bool FrontDoorVisible => _requireVisibleGamePanel && !_anchor.Visible;

        // 上一帧 hud 屏幕原点；用于决定是否需要 SetWindowPos
        private Point _hudOrigin;
        private Size _hudSize;

        // z-order 锚点：NativeHud 必须沉到 HitNumber/Cursor 之下，否则 widget 区域会遮挡伤害数字与鼠标
        // 默认 IntPtr.Zero → 退回 HWND_TOP（仅 widget 未注册前的过渡态使用）
        private IntPtr _zOrderInsertAfter;

        public NativeHudOverlay(Form owner, Control anchor, bool presentationEnabled = true, bool requireVisibleGamePanel = false)
            : base(owner, anchor, 1024f, 576f)
        {
            _presentationEnabled = presentationEnabled;
            _requireVisibleGamePanel = requireVisibleGamePanel;
            if (requireVisibleGamePanel) anchor.VisibleChanged += OnGamePanelVisibilityChanged;
            // 注册与 FocusTrace 开关解耦：注册表反映存活的 HUD 实例，
            // 诊断关闭时只是多一条注册项，probe 采集仍由 FocusTrace.Enabled 门控。
            InitializeFocusInputProbe();
            _animTick = new Timer();
            _animTick.Interval = 16;
            _animTick.Tick += OnAnimTick;
            _renderCoalesceTimer = new Timer();
            _renderCoalesceTimer.Interval = RENDER_MIN_INTERVAL_MS;
            _renderCoalesceTimer.Tick += OnRenderCoalesceTick;
            // 默认 stopped；MaybeStartTick 在 widget enroll 时启
        }

        #region Lifecycle

        /// <summary>由 Program.cs 在所有 widget 注册完毕后调用。</summary>
        public void SetReady()
        {
            if (!_presentationEnabled || PresentationRetired) return;
            _ready = true;
            RecomputeBounds();
        }

        /// <summary>
        /// Program.cs 在 HitNumberOverlay 实例化后调用，把 NativeHud 沉到 HitNumber 之下。
        /// 不调则退回 HWND_TOP（widget 区域会遮挡伤害数字 + Cursor）。
        /// </summary>
        public void SetZOrderInsertAfter(IntPtr insertAfter)
        {
            _zOrderInsertAfter = insertAfter;
            if (_ready) RecomputeBounds();
        }

        /// <summary>Panel 态调用：SW_HIDE + 停 tick。</summary>
        public void Suspend()
        {
            CancelPointerGesture("panel_suspend");
            NotifySuppressed("panel_suspend");
            if (FocusTrace.Enabled) FocusTrace.Record("hud.suspend");
            _suspendedForPanel = true;
            _suspendedAtMs = Environment.TickCount;
            _notchWidget?.BeginPanelSuspend();
            NotifyResumableState();
            if (_animTick != null) _animTick.Stop();
            _lastTickMs = 0;
            if (_renderCoalesceTimer != null) _renderCoalesceTimer.Stop();
            _renderPending = false;
            _authorityPending = false;
            DismissHudPresentation();
        }

        /// <summary>Panel 关闭后调用：重新评估 widget union 决定可见性。</summary>
        public void Resume()
        {
            if (PresentationRetired) return;
            _pointerBoundary = unchecked((uint)Environment.TickCount);
            _suspendedForPanel = false;
            // 挂起期间 widget 未 tick：把这段时长老化给瞬时行，避免旧提示在面板关闭后复活
            if (_suspendedAtMs != 0 && _notchWidget != null)
                _notchWidget.AgeTransientRowsForSuspend(
                    Math.Max(0, unchecked(Environment.TickCount - _suspendedAtMs)));
            _suspendedAtMs = 0;
            NotifyResumableState();
            if (FocusTrace.Enabled) FocusTrace.Record("hud.resume");
            RecomputeBounds();
        }

        public bool IsSuspended { get { return _suspendedForPanel; } }
        internal bool CanPresentTooltip => _presentationEnabled && !_suspendedForPanel && _ownerVisible;
        internal event Action<string> PresentationSuppressed;

        #endregion

        #region Widget 容器

        public void AddWidget(INativeHudWidget widget)
        {
            AddWidgetInternal(widget, false);
        }

        /// <summary>
        /// 在 NotchWidget 之前插入常驻只读 widget（如 PlayerHudReceiptWidget），
        /// 保证展开后的刘海浮层永远位于其 Z-order 之上。若 NotchWidget 尚未注册则退化为 AddWidget。
        /// </summary>
        internal void AddWidgetBeforeNotch(INativeHudWidget widget)
        {
            AddWidgetInternal(widget, beforeNotch: true, tooltipBand: false);
        }

        /// <summary>
        /// 将外部挂载的提示 widget（如 Player HUD 的资源/Buff Tooltip）保持在 Tooltip 浮层带：
        /// 始终位于常驻消息/刘海/主 Tooltip 之上、NpcMenu/Guidance/Dialogue 之下，
        /// 不受宿主 AddWidget 注册先后顺序影响。
        /// </summary>
        internal void AddWidgetInTooltipBand(INativeHudWidget widget)
        {
            AddWidgetInternal(widget, beforeNotch: false, tooltipBand: true);
        }

        private static bool IsAboveTooltipBand(INativeHudWidget widget)
        {
            return widget is StageMotionWidget
                || widget is NpcMenuWidget
                || widget is CF7Launcher.Guardian.Hud.Guidance.NativeGuidanceWidget
                || widget is CF7Launcher.Guardian.Hud.Dialogue.NativeDialogueWidget;
        }

        internal static void KeepMotionOnTop(List<INativeHudWidget> widgets)
        {
            int index = widgets.FindIndex(w => w is StageMotionWidget);
            if (index < 0 || index == widgets.Count - 1) return;
            var motion = widgets[index];
            widgets.RemoveAt(index);
            widgets.Add(motion);
        }

        private void RepositionTooltipBandLocked()
        {
            if (_tooltipBandWidgets.Count == 0) return;
            var band = new List<INativeHudWidget>(_tooltipBandWidgets.Count);
            for (int i = _widgets.Count - 1; i >= 0; i--)
            {
                if (_tooltipBandWidgets.Contains(_widgets[i]))
                {
                    band.Add(_widgets[i]);
                    _widgets.RemoveAt(i);
                }
            }
            if (band.Count == 0) return;
            band.Reverse();
            int insertIdx = _widgets.Count;
            for (int i = 0; i < _widgets.Count; i++)
            {
                if (IsAboveTooltipBand(_widgets[i]))
                {
                    insertIdx = i;
                    break;
                }
            }
            _widgets.InsertRange(insertIdx, band);
        }

        private void AddWidgetInternal(INativeHudWidget widget, bool beforeNotch, bool tooltipBand = false)
        {
            if (widget == null || _hudRetired) return;
            lock (_widgetsLock)
            {
                if (tooltipBand)
                {
                    _tooltipBandWidgets.Add(widget);
                }
                if (beforeNotch && _notchWidget != null)
                {
                    int notchIdx = _widgets.IndexOf(_notchWidget);
                    if (notchIdx >= 0) _widgets.Insert(notchIdx, widget);
                    else _widgets.Add(widget);
                }
                else
                {
                    _widgets.Add(widget);
                }
                RepositionTooltipBandLocked();
                // Late widgets use the same game stack. Hit testing runs in reverse paint order.
                KeepMotionOnTop(_widgets);
                if (widget is ToastWidget) _toastWidget = (ToastWidget)widget;
                if (widget is NotchWidget) _notchWidget = (NotchWidget)widget;
                if (widget is NotchInfoRowsWidget) _notchInfoRowsWidget = (NotchInfoRowsWidget)widget;
                if (widget is StageHubWidget) _stageHubWidget = (StageHubWidget)widget;
                if (widget is RightContextWidget) _rightContextWidget = (RightContextWidget)widget;
                if (widget is SafeExitPanelWidget) _safeExitPanelWidget = (SafeExitPanelWidget)widget;
                if (widget is IUiDataConsumer) _uiDataConsumerCount++;
                IUiDataLegacyConsumer legacy = widget as IUiDataLegacyConsumer;
                if (legacy != null)
                {
                    _uiDataLegacyConsumerCount++;
                    IEnumerable<string> types = legacy.LegacyTypes;
                    if (types != null)
                    {
                        foreach (string t in types)
                        {
                            if (!string.IsNullOrEmpty(t)) _registeredLegacyTypes.Add(t);
                        }
                    }
                }
                INotchNoticeConsumer notice = widget as INotchNoticeConsumer;
                if (notice != null)
                {
                    _notchNoticeConsumerCount++;
                    IEnumerable<string> cats = notice.NoticeCategories;
                    if (cats != null)
                    {
                        foreach (string c in cats)
                        {
                            if (!string.IsNullOrEmpty(c)) _registeredNoticeCategories.Add(c);
                        }
                    }
                }
            }
            SetResumableState(widget);
            widget.BoundsOrVisibilityChanged += OnWidgetBoundsChanged;
            widget.RepaintRequested += OnWidgetRepaintRequested;
            widget.AnimationStateChanged += OnWidgetAnimationStateChanged;
            // 先完成真实事件订阅，再做首次 owner reconcile。即使 HUD 尚未 SetReady，
            // 条件槽投影也必须已经一致；RecomputeBounds 会在仲裁后按 _ready 早退，不触碰窗口。
            RecomputeBounds();
        }

        public void RemoveWidget(INativeHudWidget widget)
        {
            if (widget == null || _hudRetired) return;
            lock (_widgetsLock)
            {
                if (_widgets.Remove(widget))
                {
                    _tooltipBandWidgets.Remove(widget);
                    if (_toastWidget == widget) _toastWidget = null;
                    if (_notchWidget == widget) _notchWidget = null;
                    if (_notchInfoRowsWidget == widget) _notchInfoRowsWidget = null;
                    if (_stageHubWidget == widget) _stageHubWidget = null;
                    if (_rightContextWidget == widget) _rightContextWidget = null;
                    if (_safeExitPanelWidget == widget) _safeExitPanelWidget = null;
                    if (widget is IUiDataConsumer) _uiDataConsumerCount--;
                    if (widget is IUiDataLegacyConsumer)
                    {
                        _uiDataLegacyConsumerCount--;
                        // 重建 _registeredLegacyTypes（依赖 widget 集合的 union，按需而不是每次 Add 维护单独 ref count）
                        _registeredLegacyTypes.Clear();
                        for (int i = 0; i < _widgets.Count; i++)
                        {
                            IUiDataLegacyConsumer remain = _widgets[i] as IUiDataLegacyConsumer;
                            if (remain == null) continue;
                            IEnumerable<string> types = remain.LegacyTypes;
                            if (types == null) continue;
                            foreach (string t in types)
                            {
                                if (!string.IsNullOrEmpty(t)) _registeredLegacyTypes.Add(t);
                            }
                        }
                    }
                    if (widget is INotchNoticeConsumer)
                    {
                        _notchNoticeConsumerCount--;
                        // 同样按需重建：Remove 不频繁，简单 union 重算比维护 per-category ref count 更稳
                        _registeredNoticeCategories.Clear();
                        for (int i = 0; i < _widgets.Count; i++)
                        {
                            INotchNoticeConsumer remain = _widgets[i] as INotchNoticeConsumer;
                            if (remain == null) continue;
                            IEnumerable<string> cats = remain.NoticeCategories;
                            if (cats == null) continue;
                            foreach (string c in cats)
                            {
                                if (!string.IsNullOrEmpty(c)) _registeredNoticeCategories.Add(c);
                            }
                        }
                    }
                }
            }
            UnsubscribeWidget(widget);
            if (widget is RightContextWidget)
                ((RightContextWidget)widget).ApplySlotOwner(RightContextSlotOwner.Hidden);
            if (widget is SafeExitPanelWidget)
                ((SafeExitPanelWidget)widget).ApplySlotOwner(RightContextSlotOwner.Hidden);
            RecomputeBounds();
        }

        private void UnsubscribeWidget(INativeHudWidget widget)
        {
            widget.BoundsOrVisibilityChanged -= OnWidgetBoundsChanged;
            widget.RepaintRequested -= OnWidgetRepaintRequested;
            widget.AnimationStateChanged -= OnWidgetAnimationStateChanged;
        }

        private void OnWidgetBoundsChanged(object sender, EventArgs e)
        {
            PerfTrace.Counter("nativeHud.boundsChanged");
            CounterByWidget("nativeHud.boundsSource", sender);
            if (this.IsHandleCreated && this.InvokeRequired)
            {
                try { this.BeginInvoke(new Action(RecomputeBounds)); } catch { }
                return;
            }
            RecomputeBounds();
        }

        private void OnWidgetRepaintRequested(object sender, EventArgs e)
        {
            PerfTrace.Counter("nativeHud.repaintRequested");
            CounterByWidget("nativeHud.repaintSource", sender);
            string source = GetWidgetCounterName(sender);
            var damage = e as HudRepaintRegions;
            if (this.IsHandleCreated && this.InvokeRequired)
            {
                try { this.BeginInvoke(new Action(delegate { RequestRenderFromUi(source, sender as INativeHudWidget, damage); })); } catch { }
                return;
            }
            RequestRenderFromUi(source, sender as INativeHudWidget, damage);
        }

        private void OnWidgetAnimationStateChanged(object sender, EventArgs e)
        {
            CounterByWidget("nativeHud.animStateSource", sender);
            if (this.IsHandleCreated && this.InvokeRequired)
            {
                try { this.BeginInvoke(new Action(MaybeStartTick)); } catch { }
                return;
            }
            MaybeStartTick();
        }

        #endregion

        #region Bounds 计算 + 渲染

        /// <summary>
        /// 计算 widget 集合的 bounds union（含 padding）。internal static 便于单测。
        /// 返回 null 表示无 visible widget（NativeHud 应 SW_HIDE）。
        /// 若 widget 实现 INativeHudCompositeBoundsProvider，则使用其 CompositeBounds；否则使用 ScreenBounds。
        /// CompositeBounds 只影响合成窗口，不扩大 TryHitTest 的实际交互区域。
        /// 跳过非 Visible widget 与零宽高矩形（widget 可能在 collapsing 中段返回零矩形）。
        /// </summary>
        internal static Rectangle? ComputeBoundsUnion(IEnumerable<INativeHudWidget> widgets, int padding)
        {
            if (widgets == null) return null;
            Rectangle? union = null;
            foreach (INativeHudWidget w in widgets)
            {
                if (w == null || !w.Visible) continue;
                INativeHudCompositeBoundsProvider provider = w as INativeHudCompositeBoundsProvider;
                Rectangle r = provider != null ? provider.CompositeBounds : w.ScreenBounds;
                if (r.Width <= 0 || r.Height <= 0) continue;
                union = union.HasValue ? Rectangle.Union(union.Value, r) : r;
            }
            if (!union.HasValue) return null;
            return Rectangle.Inflate(union.Value, padding, padding);
        }

        /// <summary>
        /// 按绘制层级从上到下解析实际交互命中。合成保留区不会绕过 TryHitTest，
        /// 因而透明预留像素在 WM_NCHITTEST 中保持 HTTRANSPARENT。
        /// </summary>
        internal static INativeHudWidget FindHitWidget(IList<INativeHudWidget> widgets, Point screenPt)
        {
            if (widgets == null) return null;
            for (int i = widgets.Count - 1; i >= 0; i--)
            {
                INativeHudWidget w = widgets[i];
                if (w == null || !w.Visible) continue;
                if (w.TryHitTest(screenPt)) return w;
            }
            return null;
        }

        /// <summary>
        /// 计算 widget 集合声明的 legacy type union。internal static 便于单测覆盖
        /// "QuestNotice 注册 → 含 task/announce 不含 combo" 这种关键门控不变量。
        /// </summary>
        internal static HashSet<string> BuildLegacyTypeSet(IEnumerable<INativeHudWidget> widgets)
        {
            HashSet<string> result = new HashSet<string>(StringComparer.Ordinal);
            if (widgets == null) return result;
            foreach (INativeHudWidget w in widgets)
            {
                IUiDataLegacyConsumer legacy = w as IUiDataLegacyConsumer;
                if (legacy == null) continue;
                IEnumerable<string> types = legacy.LegacyTypes;
                if (types == null) continue;
                foreach (string t in types)
                {
                    if (!string.IsNullOrEmpty(t)) result.Add(t);
                }
            }
            return result;
        }

        /// <summary>
        /// 判断是否需要启动 animation tick：任一 visible widget 声明 WantsAnimationTick。
        /// internal static 便于单测。
        /// </summary>
        internal static bool ShouldRunAnimationTick(IEnumerable<INativeHudWidget> widgets)
        {
            if (widgets == null) return false;
            foreach (INativeHudWidget w in widgets)
            {
                if (w == null || !w.Visible) continue;
                if (w.WantsAnimationTick) return true;
            }
            return false;
        }

        private void OnGamePanelVisibilityChanged(object sender, EventArgs args)
        {
            if (FrontDoorVisible)
            {
                CancelPointerGesture("game_panel_hidden");
                _animTick?.Stop();
                DismissHudPresentation();
                return;
            }
            RecomputeBounds();
        }

        private void RecomputeBounds()
        {
            if (PresentationRetired) return;
            InvalidateWholeBitmap();
            ReconcileRightContextSlotOwner();
            if (FocusTrace.Enabled)
            {
                if (_stageHubWidget != null && _stageHubWidget.RequestsStageDecision)
                    FocusTrace.SetTarget(_stageHubWidget.ScreenBounds);
                else if (_rightContextWidget != null)
                    FocusTrace.SetTarget(_rightContextWidget.ScreenBounds);
            }
            if (!_ready || FrontDoorVisible || _suspendedForPanel) return;

            INativeHudWidget[] snapshot;
            lock (_widgetsLock) { snapshot = _widgets.ToArray(); }

            Rectangle? padded = ComputeBoundsUnion(snapshot, _padding);
            if (!padded.HasValue)
            {
                if (_animTick != null) _animTick.Stop();
                DismissHudPresentation();
                return;
            }
            Rectangle hudRect = padded.Value;
            bool windowPlacementChanged = !_shown
                || _hudOrigin.X != hudRect.X
                || _hudOrigin.Y != hudRect.Y
                || _hudSize.Width != hudRect.Width
                || _hudSize.Height != hudRect.Height;

            EnsureComposedBitmap(hudRect.Width, hudRect.Height);
            IntPtr insertAfter = _zOrderInsertAfter == IntPtr.Zero ? HWND_TOP : _zOrderInsertAfter;
            _hudOrigin = new Point(hudRect.X, hudRect.Y);
            _hudSize = new Size(hudRect.Width, hudRect.Height);

            if (windowPlacementChanged)
            {
                if (FocusTrace.Enabled) _focusPlacementGeneration++;
                if (FocusTrace.Enabled) FocusTrace.Record("hud.placement",
                    new { hudRect, shown = _shown, suspended = _suspendedForPanel, insertAfter = insertAfter.ToInt64() });
            }
            _renderPending = false;
            _authorityPending = false;
            if (_renderCoalesceTimer != null) _renderCoalesceTimer.Stop();
            // ULW 一次提交新位图、位置和尺寸。提前 SetWindowPos 会把整层旧内容
            // 移到新原点；tooltip 显隐/避让改变 union 时，其余 HUD 就会短暂错位。
            RenderToBitmapAndCommit();
            if (windowPlacementChanged)
            {
                // 首次显示也必须在新画面提交后；这里只恢复层级/可见性，不再改几何。
                // 原有 owner/前台门控与 HitNumber/Cursor 层级由 ShowOverlayBelow 保留。
                ShowOverlayBelow(insertAfter);
            }
            MaybeStartTick();
        }

        private void ReconcileRightContextSlotOwner()
        {
            RightContextWidget rightContext;
            SafeExitPanelWidget safeExit;
            StageHubWidget stageHub;
            lock (_widgetsLock)
            {
                rightContext = _rightContextWidget;
                safeExit = _safeExitPanelWidget;
                stageHub = _stageHubWidget;
            }
            _rightContextSlotOwner =
                ResolveAndProjectRightContextSlotOwner(rightContext, safeExit, stageHub);
        }

        /// <summary>
        /// 右侧条件槽唯一仲裁点（兼容双参旧测试）。
        /// </summary>
        internal static RightContextSlotOwner ResolveAndProjectRightContextSlotOwner(
            RightContextWidget rightContext,
            SafeExitPanelWidget safeExit)
        {
            return ResolveAndProjectRightContextSlotOwner(rightContext, safeExit, null);
        }

        /// <summary>
        /// 右侧条件槽与中上区关卡决策跨区仲裁点。
        /// 关卡决策（StageHubWidget 或兼容态 RightContextWidget）存活时，安全退出面板与右侧提示槽统一让位，
        /// 禁止同时存在两组互斥决策按钮。
        /// </summary>
        internal static RightContextSlotOwner ResolveAndProjectRightContextSlotOwner(
            RightContextWidget rightContext,
            SafeExitPanelWidget safeExit,
            StageHubWidget stageHub)
        {
            RightContextSlotOwner owner;
            if ((stageHub != null && stageHub.RequestsStageDecision)
                || (rightContext != null && rightContext.RequestsStageDecision))
                owner = RightContextSlotOwner.StageDecision;
            else if (safeExit != null && safeExit.RequestsTransactionDecision)
                owner = RightContextSlotOwner.TransactionDecision;
            else if (rightContext != null && rightContext.RequestsActionableNotice)
                owner = RightContextSlotOwner.ActionableNotice;
            else if (rightContext != null && rightContext.RequestsContextHint)
                owner = RightContextSlotOwner.ContextHint;
            else
                owner = RightContextSlotOwner.Hidden;

            if (rightContext != null) rightContext.ApplySlotOwner(owner);
            if (safeExit != null) safeExit.ApplySlotOwner(owner);
            return owner;
        }

        internal RightContextSlotOwner RightContextSlotOwnerForTest
        {
            get { return _rightContextSlotOwner; }
        }

        private void EnsureComposedBitmap(int w, int h)
        {
            int targetWidth = Math.Max(1, w);
            int targetHeight = Math.Max(1, h);
            if (_composedBitmap != null &&
                _composedW == targetWidth &&
                _composedH == targetHeight)
            {
                return;
            }

            // Allocation can fail; keep the previous valid surface until replacement is complete.
            Bitmap replacement = new Bitmap(targetWidth, targetHeight,
                System.Drawing.Imaging.PixelFormat.Format32bppPArgb);
            Bitmap previous = System.Threading.Interlocked.Exchange(
                ref _composedBitmap,
                replacement);
            _composedW = targetWidth;
            _composedH = targetHeight;
            if (previous != null) previous.Dispose();
        }

        private void RenderToBitmapAndCommit()
        {
            if (!CanRenderHud) return;
            if (_composedBitmap == null) return;
            var observer = RenderTimingObserver;
            var renderStart = observer == null ? 0 : System.Diagnostics.Stopwatch.GetTimestamp();

            INativeHudWidget[] snapshot;
            lock (_widgetsLock) { snapshot = _widgets.ToArray(); }

            int painted = 0, visible = 0;
            // Retain the existing single painter, hit test and widget order. Only the
            // transport is split. Include unchanged widgets, not just this tick's damage.
            bool planBands = _sharedPresentation?.SupportsBands == true && snapshot.Length is >= 2 and <= 32;
            Span<Rectangle> ink = planBands ? stackalloc Rectangle[snapshot.Length] : default;
            int inkCount = 0;
            using var dirty = TakeDirtyRegion(out var uploadDamage,out var clearBounds);
            if (FocusTrace.Enabled) _focusPaintGeneration++;
            using (Graphics g = Graphics.FromImage(_composedBitmap))
            {
                g.CompositingMode = CompositingMode.SourceCopy;
                if (dirty == null) g.Clear(Color.FromArgb(0, 0, 0, 0));
                else
                {
                    // Graphics.Clear ignores the clip. SourceCopy fill clears
                    // only damaged pixels, including formerly translucent ones.
                    g.SetClip(dirty, CombineMode.Intersect);
                    g.FillRectangle(Brushes.Transparent,clearBounds);
                }
                g.CompositingMode = CompositingMode.SourceOver;
                g.SmoothingMode = SmoothingMode.AntiAlias;
                g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.ClearTypeGridFit;

                for (int i = 0; i < snapshot.Length; i++)
                {
                    INativeHudWidget w = snapshot[i];
                    if (!w.Visible) continue;
                    visible++;
                    if (planBands)
                    {
                        Rectangle bounds = LocalPaintBounds(w);
                        if (bounds.Width <= 0 || bounds.Height <= 0) planBands = false;
                        else ink[inkCount++] = bounds;
                    }
                    if (dirty != null)
                    {
                        if (w is Hud.PlayerInfo.PlayerHudBottomWidget deck && !TouchesDeckInk(dirty,deck)) continue;
                        var paintBounds = LocalPaintBounds(w);
                        if (w is Hud.PlayerInfo.PlayerHudBuffWidget)
                        {
                            // Buff slots and pager end inside ScreenBounds. Another widget's
                            // damage in the bottom clearing margin does not touch their ink.
                            int bottom = w.ScreenBounds.Bottom - _hudOrigin.Y + 1;
                            paintBounds.Height = Math.Clamp(bottom - paintBounds.Top, 0, paintBounds.Height);
                        }
                        if (!dirty.IsVisible(paintBounds)) continue;
                    }
                    painted++;
                    if (w is Hud.PlayerInfo.PlayerHudBottomWidget) DeckPaintEntries++;
                    CounterByWidget("nativeHud.paintSource", w);
                    GraphicsState state = g.Save();
                    try { w.Paint(g, 1.0f, _hudOrigin); }
                    catch (Exception ex) { InvalidateWholeBitmap(); LogManager.Log("[NativeHud] widget Paint throw: " + ex.Message); }
                    finally { g.Restore(state); }
                }
            }
            LastPaintedWidgetCount = painted;

            if(_sharedPresentation!=null && visible==0)
            {
                DismissHudPresentation();
                return;
            }
            // 焦点观察只读取原有提交的结果，不切换 DC/提交实现。
            var commitStart = observer == null ? 0 : System.Diagnostics.Stopwatch.GetTimestamp();
            HudRasterBands? bands = planBands ? HudRasterBands.Plan(ink[..inkCount]) : null;
            if (!TryCommitSharedBitmap(uploadDamage,bands)) CommitBitmap(_composedBitmap, _hudOrigin.X, _hudOrigin.Y, 255);
            if (observer != null)
            {
                try { observer(System.Diagnostics.Stopwatch.GetElapsedTime(renderStart, commitStart).TotalMilliseconds,
                    System.Diagnostics.Stopwatch.GetElapsedTime(commitStart).TotalMilliseconds, _composedBitmap.Width, _composedBitmap.Height); }
                catch (Exception ex) { RenderTimingObserver = null; LogManager.Log("[NativeHud] timing observer disabled: " + ex.Message); }
            }
            _lastCommitTick = Environment.TickCount;
            PerfTrace.Counter(_sharedPresentation==null?"nativeHud.commit":"nativeHud.sharedRasterSubmit");
            if (painted > 0)
                PerfTrace.Counter("nativeHud.paintWidget", painted);
        }

        private void InvalidateWholeBitmap()
        {
            _fullRepaint = true;
            _dirtyRectangles.Clear();
            _exclusiveFocusDamage = null;
        }

        private bool TouchesDeckInk(Region dirty,Hud.PlayerInfo.PlayerHudBottomWidget deck)
        {
            var viewport=deck.InkViewport;
            float scale=viewport.Height/576f;
            bool Touches(int left,int top,int right,int bottom)
            {
                var ink=Rectangle.FromLTRB(viewport.X+(int)Math.Floor(left*scale),
                    viewport.Y+(int)Math.Floor(top*scale),viewport.X+(int)Math.Ceiling(right*scale),
                    viewport.Y+(int)Math.Ceiling(bottom*scale));
                ink.Offset(-_hudOrigin.X,-_hudOrigin.Y);
                var padded=Rectangle.Intersect(Rectangle.Inflate(ink,_padding,_padding),new Rectangle(0,0,_composedW,_composedH));
                // Padding is needed for clearing, but is not painted across the empty rail/deck seam.
                return dirty.IsVisible(padded) && dirty.IsVisible(ink);
            }
            return Touches(0,513,1024,576) || deck.HasColdRail && Touches(585,483,1024,513);
        }

        private Rectangle LocalPaintBounds(INativeHudWidget widget)
        {
            Rectangle bounds = widget is INativeHudCompositeBoundsProvider provider
                ? provider.CompositeBounds : widget.ScreenBounds;
            bounds.Inflate(_padding, _padding);
            bounds.Offset(-_hudOrigin.X, -_hudOrigin.Y);
            return Rectangle.Intersect(bounds, new Rectangle(0, 0, _composedW, _composedH));
        }

        private void InvalidateWidget(INativeHudWidget widget, HudRepaintRegions damage)
        {
            if (_fullRepaint) return;
            bool member;
            lock (_widgetsLock) { member = widget != null && _widgets.Contains(widget); }
            if (!_partialRepaintEnabled || _sharedPresentation == null || !member || !widget.Visible)
            { InvalidateWholeBitmap(); return; }
            Rectangle bounds = LocalPaintBounds(widget);
            var focus = damage?.Bounds.Length > 0 ? widget as Hud.PlayerInfo.PlayerHudFocusTargetWidget : null;
            if (_dirtyRectangles.Count == 0) _exclusiveFocusDamage = focus;
            else if (!ReferenceEquals(_exclusiveFocusDamage, focus)) _exclusiveFocusDamage = null;
            if (damage == null || damage.Bounds.Length == 0)
            {
                if (widget is Hud.PlayerInfo.PlayerHudBuffWidget)
                {
                    var rail=widget.ScreenBounds;
                    bounds.Width=Math.Min(bounds.Right,rail.Right-_hudOrigin.X+1)-bounds.Left;
                    bounds.Height=Math.Min(bounds.Bottom,rail.Bottom-_hudOrigin.Y)-bounds.Top;
                }
                AddDirtyRectangle(bounds);
                return;
            }
            foreach (var screen in damage.Bounds)
            {
                var local = screen;
                local.Offset(-_hudOrigin.X, -_hudOrigin.Y);
                AddDirtyRectangle(Rectangle.Intersect(local, bounds));
                if (_fullRepaint) return;
            }
        }

        private void AddDirtyRectangle(Rectangle bounds)
        {
            if (bounds.Width < 1 || bounds.Height < 1)
            { InvalidateWholeBitmap(); return; }
            if (_dirtyRectangles.Contains(bounds)) return;
            if (_dirtyRectangles.Count >= 16)
            {
                if (_exclusiveFocusDamage == null) { InvalidateWholeBitmap(); return; }
                // Several packets may update the same visible number widths before Paint.
                // Collapse overlapping rectangles for this one known source only.
                for (int i = _dirtyRectangles.Count - 1; i >= 0; i--)
                {
                    if (!_dirtyRectangles[i].IntersectsWith(bounds)) continue;
                    bounds = Rectangle.Union(bounds, _dirtyRectangles[i]);
                    _dirtyRectangles.RemoveAt(i);
                }
                if (_dirtyRectangles.Count == 16)
                {
                    foreach (var pending in _dirtyRectangles) bounds = Rectangle.Union(bounds, pending);
                    _dirtyRectangles.Clear();
                }
            }
            _dirtyRectangles.Add(bounds);
        }

        private Region TakeDirtyRegion(out Rectangle[] uploadDamage,out Rectangle clearBounds)
        {
            uploadDamage = null;
            clearBounds = Rectangle.Empty;
            Region dirty = null;
            LastPaintedPixels = (long)_composedW * _composedH;
            if (_partialRepaintEnabled && _sharedPresentation != null && !_fullRepaint && _dirtyRectangles.Count > 0)
            {
                dirty = new Region(Rectangle.Empty);
                foreach (Rectangle rect in _dirtyRectangles)
                {
                    dirty.Union(rect);
                    clearBounds=clearBounds.IsEmpty ? rect : Rectangle.Union(clearBounds,rect);
                }
                if (_sharedPresentation.SupportsDamage) uploadDamage = _dirtyRectangles.ToArray();
                if (RenderTimingObserver != null)
                {
                    LastPaintedPixels = 0;
                    using var matrix = new Matrix();
                    foreach (RectangleF rect in dirty.GetRegionScans(matrix))
                        LastPaintedPixels += (long)(rect.Width * rect.Height);
                }
            }
            // Consume before Paint: a painter may request the following frame.
            _fullRepaint = false;
            _dirtyRectangles.Clear();
            _exclusiveFocusDamage = null;
            return dirty;
        }

        private void RequestRenderFromUi(string source, INativeHudWidget widget, HudRepaintRegions damage)
        {
            if (!CanRenderHud) return;
            if (_composedBitmap == null) return;
            InvalidateWidget(widget, damage);
            if (!string.IsNullOrEmpty(source))
                PerfTrace.Counter("nativeHud.renderQueued." + source);

            _renderPending = true;
            if (damage?.Authoritative == true)
            {
                DispatchObserver?.Invoke("authority", 0);
                if (_postFocusUpdates)
                {
                    _authorityPending = true;
                    if (_authorityPosted) return;
                    _authorityPosted = true;
                    _renderCoalesceTimer?.Stop();
                    try
                    {
                        BeginInvoke(new Action(FlushPostedAuthority));
                        return;
                    }
                    catch (InvalidOperationException)
                    {
                        _authorityPending = _authorityPosted = false;
                    }
                }
            }
            if (_authorityPending) return;
            int now = Environment.TickCount;
            int elapsed = _lastCommitTick == 0 ? RENDER_MIN_INTERVAL_MS : unchecked(now - _lastCommitTick);
            int delay = elapsed >= RENDER_MIN_INTERVAL_MS ? 1 : RENDER_MIN_INTERVAL_MS - elapsed;
            delay = Math.Max(1, Math.Min(RENDER_MIN_INTERVAL_MS, delay));
            if (_renderCoalesceTimer != null)
            {
                _renderCoalesceTimer.Interval = delay;
                DispatchObserver?.Invoke("timer-arm", delay);
                if (!_renderCoalesceTimer.Enabled)
                    _renderCoalesceTimer.Start();
            }
        }

        private void FlushPostedAuthority()
        {
            _authorityPosted = false;
            if (!_authorityPending) return;
            _authorityPending = false;
            DispatchObserver?.Invoke("posted-wake", 0);
            if (!_renderPending || !CanRenderHud || _composedBitmap == null || IsDisposed) return;
            _renderPending = false;
            DispatchObserver?.Invoke("posted-start", 0);
            RenderToBitmapAndCommit();
        }

        private void OnRenderCoalesceTick(object sender, EventArgs e)
        {
            DispatchObserver?.Invoke("timer-wake", 0);
            if (_renderCoalesceTimer != null)
                _renderCoalesceTimer.Stop();
            if (!_renderPending || _authorityPending) return;
            if (!CanRenderHud || _composedBitmap == null)
            {
                _renderPending = false;
                return;
            }

            int elapsed = _lastCommitTick == 0
                ? RENDER_MIN_INTERVAL_MS
                : unchecked(Environment.TickCount - _lastCommitTick);
            if (elapsed < RENDER_MIN_INTERVAL_MS)
            {
                if (_renderCoalesceTimer != null)
                {
                    _renderCoalesceTimer.Interval = Math.Max(1, RENDER_MIN_INTERVAL_MS - elapsed);
                    _renderCoalesceTimer.Start();
                }
                return;
            }

            _renderPending = false;
            DispatchObserver?.Invoke("timer-start", 0);
            RenderToBitmapAndCommit();
        }

        private static string GetWidgetCounterName(object widget)
        {
            if (widget == null) return "unknown";
            string name = widget.GetType().Name;
            return string.IsNullOrEmpty(name) ? "unknown" : name;
        }

        private static void CounterByWidget(string prefix, object widget)
        {
            PerfTrace.Counter(prefix + "." + GetWidgetCounterName(widget));
        }

        private void MaybeStartTick()
        {
            if (!CanRenderHud) return;
            if (_animTick == null) return;

            INativeHudWidget[] snapshot;
            lock (_widgetsLock) { snapshot = _widgets.ToArray(); }

            bool wantsTick = ShouldRunAnimationTick(snapshot);
            if (wantsTick && !_animTick.Enabled)
            {
                _lastTickMs = 0;
                _animTick.Start();
            }
            else if (!wantsTick && _animTick.Enabled)
            {
                _animTick.Stop();
                _lastTickMs = 0;
            }
        }

        private int _lastTickMs;
        private void OnAnimTick(object sender, EventArgs e)
        {
            if (!CanRenderHud) return;
            PerfTrace.Counter("nativeHud.animTick");
            int now = Environment.TickCount;
            int delta = ComputeAnimationDeltaForTest(_lastTickMs, now);
            _lastTickMs = now;

            INativeHudWidget[] snapshot;
            lock (_widgetsLock) { snapshot = _widgets.ToArray(); }

            for (int i = 0; i < snapshot.Length; i++)
            {
                INativeHudWidget w = snapshot[i];
                if (!w.Visible || !w.WantsAnimationTick) continue;
                CounterByWidget("nativeHud.tickSource", w);
                try { w.Tick(delta); }
                catch (Exception ex) { LogManager.Log("[NativeHud] widget Tick throw: " + ex.Message); }
            }
            // Tick 本身不等于需要重绘。需要视觉更新的 widget 会在 Tick 内发 RepaintRequested
            // 或 BoundsOrVisibilityChanged；这里无条件 Commit 会在 BGM mini wave / combo hit 期间
            // 以 60fps 重绘整个 HUD union，连同小地图 PNG 剪影一起占用 UI 线程和 GDI CPU。
            MaybeStartTick();
        }

        internal static int ComputeAnimationDeltaForTest(int lastTickMs, int now)
        {
            if (lastTickMs == 0) return 16;
            int delta = Math.Max(1, unchecked(now - lastTickMs));
            return Math.Min(delta, ANIM_TICK_MAX_DELTA_MS);
        }

        #endregion

        #region UiData 派发

        /// <summary>
        /// XmlSocketServer / FrameTask 入口。解析合批包 → 更新 snapshot → 通知 IUiDataConsumer widget。
        /// 调用线程不固定（socket worker / UI 线程都可能），内部 BeginInvoke 切回 UI 线程。
        /// </summary>
        public void HandleUiData(string rawData)
        {
            if (string.IsNullOrEmpty(rawData)) return;
            HandleUiData(new UiDataPacket(rawData));
        }

        /// <summary>
        /// P1 perf：tee 路径已解析的 packet 入口；与 string 入口语义等价。
        /// 各方共享同一份 Pairs/LegacyType，避免 WebOverlay/NativeHud 各自再 Split('|')。
        /// </summary>
        public void HandleUiData(UiDataPacket pkt)
        {
            if (pkt == null || pkt.Pairs.Length == 0) return;
            // Fast path：无任何 UiData 消费者（KV / legacy）时整条路径都没意义。
            if (_uiDataConsumerCount == 0 && _uiDataLegacyConsumerCount == 0) return;

            // 旧版 (type|f1|f2) 格式优先探测
            if (pkt.IsLegacy)
            {
                if (_uiDataLegacyConsumerCount == 0) return;
                bool typeRegistered;
                lock (_widgetsLock) { typeRegistered = _registeredLegacyTypes.Contains(pkt.LegacyType); }
                if (!typeRegistered) return;
                if (!this.IsHandleCreated) return;
                PerfTrace.Counter("nativeHud.uiLegacy");
                string capturedType = pkt.LegacyType;
                string[] capturedFields = pkt.LegacyFields;
                try
                {
                    this.BeginInvoke(new Action(delegate
                    {
                        DispatchLegacyUiDataToWidgets(capturedType, capturedFields);
                    }));
                }
                catch { }
                return;
            }

            if (_uiDataConsumerCount == 0) return;

            bool hasSaveEvents = false;
            HashSet<string> changedKeys = new HashSet<string>();
            Dictionary<string, string> snapshotCopy;
            lock (_uiDataLock)
            {
                foreach (KeyValuePair<string, string> kv in UiDataPacketParser.ParseFrom(pkt))
                {
                    string key = kv.Key;
                    if (key == "s" || key == "sv") hasSaveEvents = true;
                    string fullPiece = kv.Value;
                    string prev;
                    if (!_uiDataSnapshot.TryGetValue(key, out prev) || prev != fullPiece)
                    {
                        _uiDataSnapshot[key] = fullPiece;
                        changedKeys.Add(key);
                    }
                }
                // 保存反馈和 SafeExit 消费有序事件；相同终态也可能属于新的保存尝试。
                if (changedKeys.Count == 0 && !hasSaveEvents) return;
                // 拷贝快照传给 UI 线程，避免 socket 线程后续修改时 widget 读到并发状态
                snapshotCopy = new Dictionary<string, string>(_uiDataSnapshot);
            }
            PerfTrace.Counter("nativeHud.uiPacket");
            PerfTrace.Counter("nativeHud.uiChangedKeys", changedKeys.Count);

            if (!this.IsHandleCreated) return;
            try
            {
                this.BeginInvoke(new Action(delegate
                {
                    DispatchUiDataToWidgets(pkt, snapshotCopy, changedKeys, hasSaveEvents);
                }));
            }
            catch { }
        }

        private void DispatchUiDataToWidgets(UiDataPacket packet, Dictionary<string, string> snapshot, HashSet<string> changedKeys, bool hasSaveEvents)
        {
            INativeHudWidget[] widgetSnapshot;
            lock (_widgetsLock) { widgetSnapshot = _widgets.ToArray(); }

            int dispatched = 0;
            for (int i = 0; i < widgetSnapshot.Length; i++)
            {
                SafeExitPanelWidget safeExit = widgetSnapshot[i] as SafeExitPanelWidget;
                if (safeExit != null)
                {
                    if (!hasSaveEvents) continue;
                    // 只投递原始序列一次；终值快照会吞掉同帧 sv:1 → sv:2。
                    dispatched++;
                    try { safeExit.HandleUiData(packet); }
                    catch (Exception ex) { LogManager.Log("[NativeHud] SafeExit UiData throw: " + ex.Message); }
                    continue;
                }
                RightContextWidget right = widgetSnapshot[i] as RightContextWidget;
                if (hasSaveEvents && right != null)
                {
                    try { right.HandleSaveUiData(packet); }
                    catch (Exception ex) { LogManager.Log("[NativeHud] Save feedback UiData throw: " + ex.Message); }
                }
                if (changedKeys.Count == 0) continue;
                IUiDataConsumer consumer = widgetSnapshot[i] as IUiDataConsumer;
                if (consumer == null) continue;
                dispatched++;
                try { consumer.OnUiDataChanged(snapshot, changedKeys); }
                catch (Exception ex) { LogManager.Log("[NativeHud] widget UiData throw: " + ex.Message); }
            }
            if (dispatched > 0)
                PerfTrace.Counter("nativeHud.dispatchUi", dispatched);
        }

        private void DispatchLegacyUiDataToWidgets(string type, string[] fields)
        {
            INativeHudWidget[] widgetSnapshot;
            lock (_widgetsLock) { widgetSnapshot = _widgets.ToArray(); }

            int dispatched = 0;
            for (int i = 0; i < widgetSnapshot.Length; i++)
            {
                IUiDataLegacyConsumer consumer = widgetSnapshot[i] as IUiDataLegacyConsumer;
                if (consumer == null) continue;
                dispatched++;
                try { consumer.OnLegacyUiData(type, fields); }
                catch (Exception ex) { LogManager.Log("[NativeHud] widget LegacyUiData throw: " + ex.Message); }
            }
            if (dispatched > 0)
                PerfTrace.Counter("nativeHud.dispatchLegacy", dispatched);
        }

        #endregion

        #region 命中测试 + 鼠标路由

        // Win32: 防止点击 NativeHud 转移激活状态（否则 GuardianForm.Deactivate → OverlayBase.HideOverlay → SW_HIDE）
        private const int WM_MOUSEACTIVATE = 0x0021;
        private const int MA_NOACTIVATE = 3;
        internal Func<Form,int,IntPtr,bool> UserReturnWindowMessage;

        protected override void WndProc(ref Message m)
        {
            if (UserReturnWindowMessage?.Invoke(this,m.Msg,m.LParam) == true)
            {
                m.Result = m.Msg == WM_MOUSEACTIVATE ? new IntPtr(4) : IntPtr.Zero;
                TraceFocusMouseActivate(m);
                return;
            }
            bool pointer = IsFocusMouseMessage(m.Msg);
            var traceLease = pointer ? FocusTrace.TryCaptureLease() : null;
            _pointerSourceSucceeded = null; _pointerSourceDevice = _pointerSourceOrigin = null; _pointerSourceFailure = null;
            bool queued = pointer && HasQueuedPointerTimestamp();
            uint pointerTime = pointer ? (queued ? QueuedPointerMessageTime() : unchecked((uint)GetMessageTime())) : 0;
            if (pointer && queued)
            {
                uint messageTime = pointerTime;
                long packed = m.LParam.ToInt64();
                Point point = PointToScreen(new Point((short)packed, (short)(packed >> 16)));
                var decision = HitTestScreen(point) as IStageDecisionInputBoundary;
                bool current = !_suspendedForPanel && IsOwnerSessionForeground()
                    && (!_pointerBoundary.HasValue || PointerInputBoundary.IsCurrent(messageTime, _pointerBoundary.Value))
                    && (decision == null || PointerInputBoundary.IsCurrent(messageTime, decision.InputBoundaryTick));
                if (!current)
                {
                    if (FocusTrace.Enabled) FocusTrace.Record("hud.stale_pointer", new {
                        message = m.Msg, messageTime, boundary = _pointerBoundary,
                        businessBoundary = decision?.InputBoundaryTick, foreground = IsOwnerSessionForeground()
                    });
                    CancelPointerGesture("stale_queued_edge", false);
                    // 被拒绝的 up 不进入 WinForms 默认处理，必须自行释放旧 capture。
                    if (Capture) Capture = false;
                    m.Result = IntPtr.Zero;
                    return;
                }
            }
            if (m.Msg == WM_MOUSEACTIVATE)
            {
                // 关键：返回 MA_NOACTIVATE 让点击不抢前台。
                // WS_EX_NOACTIVATE 只阻止"自动"激活（show/click），不阻止系统在某些路径下重排 z-order；
                // 显式拦 WM_MOUSEACTIVATE 才能保证 GuardianForm 永远不 Deactivate，widget 可被反复点击。
                m.Result = (IntPtr)MA_NOACTIVATE;
                TraceFocusMouseActivate(m);
                return;
            }
            if (m.Msg == WM_NCHITTEST)
            {
                long lp = m.LParam.ToInt64();
                int sx = (short)(lp & 0xFFFF);
                int sy = (short)((lp >> 16) & 0xFFFF);
                Point screenPt = new Point(sx, sy);

                INativeHudWidget[] snapshot;
                lock (_widgetsLock) { snapshot = _widgets.ToArray(); }
                INativeHudWidget hit = FindHitWidget(snapshot, screenPt);
                if (hit != null)
                {
                    m.Result = (IntPtr)1; // HTCLIENT
                    TraceFocusHitTest(screenPt, hit, m.Result);
                    return;
                }
                m.Result = (IntPtr)HTTRANSPARENT;
                TraceFocusHitTest(screenPt, null, m.Result);
                return;
            }
            if (FocusTrace.Enabled && IsFocusMouseMessage(m.Msg))
            {
                long started = System.Diagnostics.Stopwatch.GetTimestamp();
                NativeMouseFocusSample sample = TraceFocusNativeMouse(m, "enter", started, lease: traceLease,
                    available: queued, messageTime: pointerTime);
                string dispatchOutcome = "threw";
                try { DispatchWindowPointer(ref m); dispatchOutcome = "returned"; }
                finally { TraceFocusNativeMouse(m, "exit", started, sample, outcome: dispatchOutcome); }
                return;
            }
            DispatchWindowPointer(ref m);
        }

        private void DispatchWindowPointer(ref Message m)
        {
            if (_worldPointerAuthority != null)
            {
                if (m.Msg == 0x001F) CancelPointerGesture("hud_cancel_mode"); // WM_CANCELMODE
                if (m.Msg is >= 0x0201 and <= 0x020D && m.Msg != 0x020A)
                {
                    // Game keeps keyboard focus. WinForms need not run its default mouse
                    // activation or capture path to deliver a HUD button edge.
                    if (FallbackPointerAvailable && m.Msg is (0x0201 or 0x0202 or 0x0203))
                    {
                        long packed = m.LParam.ToInt64();
                        var args = new MouseEventArgs(MouseButtons.Left, 1, (short)packed, (short)(packed >> 16), 0);
                        if (m.Msg == 0x0202) OnMouseUp(args);
                        else OnMouseDown(args);
                    }
                    m.Result = IntPtr.Zero;
                    return;
                }
                if (m.Msg == 0x020A)
                {
                    long packed = m.LParam.ToInt64();
                    if (TryRouteBoundFallbackWheel(new Point((short)packed, (short)(packed >> 16)),
                        (short)(m.WParam.ToInt64() >> 16)))
                    {
                        m.Result = IntPtr.Zero;
                        return;
                    }
                }
            }
            base.WndProc(ref m);
        }

        // Phase 4：鼠标事件路由。命中 widget → 转屏幕坐标 → OnMouseEvent。
        // 仅向当前命中 widget 派发；hover 切换通过 Move 事件 + widget 自身 idx 比对处理。
        private INativeHudWidget _lastHoverWidget;
        private bool _handlingMouseUp;

        private string _focusGesture;
        private uint? _pointerBoundary;
        private long _pointerInputGeneration;

        internal void CancelPointerGesture(string reason = "explicit", bool advanceBoundary = true)
        {
            ++_pointerInputGeneration;
            if (advanceBoundary) _pointerBoundary = unchecked((uint)Environment.TickCount);
            _mainHudWorldInput?.Cancel(reason);
            _fallbackHudInput?.Cancel(reason);
            if (FocusTrace.Enabled && _leftDownWidget != null)
                FocusTrace.Record("hud.cancel", new { reason, widget = _leftDownWidget.GetType().Name }, _focusGesture);
            INativeHudWidget down = _leftDownWidget;
            INativeHudWidget hover = _lastHoverWidget;
            _leftDownWidget = null;
            _lastHoverWidget = null;

            MouseEventArgs cancelArgs = new MouseEventArgs(
                MouseButtons.None, 0, 0, 0, 0);
            if (down != null)
            {
                try { down.OnMouseEvent(cancelArgs, MouseEventKind.Cancel); }
                catch (Exception ex) { LogManager.Log("[NativeHud] widget Cancel throw: " + ex.Message); }
            }
            if (hover != null)
            {
                try { hover.OnMouseEvent(cancelArgs, MouseEventKind.Leave); }
                catch (Exception ex) { LogManager.Log("[NativeHud] widget Leave throw: " + ex.Message); }
            }
        }

        protected override void OnOwnerVisibilityChanged(bool ownerVisible)
        {
            _pointerBoundary = unchecked((uint)Environment.TickCount);
            base.OnOwnerVisibilityChanged(ownerVisible);
            if (!ownerVisible)
            {
                CancelPointerGesture("owner_hidden");
                NotifySuppressed("owner_hidden");
            }
            NotifyResumableState();
            if(_sharedPresentation!=null)
            {
                if(!ownerVisible)DismissHudPresentation();
                else OnSharedPresentationChanged();
            }
        }

        private void SetResumableState(INativeHudWidget widget)
        {
            INativeHudResumable resumable = widget as INativeHudResumable;
            if (resumable == null) return;
            try { resumable.SetHostSuppressed(!_presentationEnabled || _suspendedForPanel || !_ownerVisible); }
            catch (Exception ex) { LogManager.Log("[NativeHud] widget SetHostSuppressed throw: " + ex.Message); }
        }

        private void NotifyResumableState()
        {
            INativeHudWidget[] snapshot;
            lock (_widgetsLock) { snapshot = _widgets.ToArray(); }
            for (int i = 0; i < snapshot.Length; i++) SetResumableState(snapshot[i]);
        }

        /// <summary>
        /// 宿主压隐广播：整层被强制收起（panel suspend / owner 失焦）时，互动会话型
        /// widget（NPC 菜单等）需要就地终结而不是随层隐藏后在 Resume 复活。
        /// 只向显式实现 INativeHudSuppressionAware 的 widget 派发；逐个隔离异常。
        /// </summary>
        private void NotifySuppressed(string reason)
        {
            try { PresentationSuppressed?.Invoke(reason); }
            catch (Exception ex) { LogManager.Log("[NativeHud] pending presentation suppress throw: " + ex.Message); }
            INativeHudWidget[] snapshot;
            lock (_widgetsLock) { snapshot = _widgets.ToArray(); }
            for (int i = 0; i < snapshot.Length; i++)
            {
                INativeHudSuppressionAware aware = snapshot[i] as INativeHudSuppressionAware;
                if (aware == null) continue;
                try { aware.OnHostSuppressed(reason); }
                catch (Exception ex) { LogManager.Log("[NativeHud] widget OnHostSuppressed throw: " + ex.Message); }
            }
        }

        protected override void OnMouseCaptureChanged(EventArgs e)
        {
            base.OnMouseCaptureChanged(e);
            if (FocusTrace.Enabled && _leftDownWidget != null)
                FocusTrace.Record("hud.capture_changed", new { capture = Capture, handlingUp = _handlingMouseUp }, _focusGesture);
            if (!_handlingMouseUp && _sharedPresentation == null && !Capture)
                CancelPointerGesture("capture_lost");
        }

        protected override void OnHandleDestroyed(EventArgs e)
        {
            CancelPointerGesture("hud_handle_destroyed");
            base.OnHandleDestroyed(e);
        }

        private INativeHudWidget HitTestScreen(Point screenPt)
        {
            INativeHudWidget[] snapshot;
            lock (_widgetsLock) { snapshot = _widgets.ToArray(); }
            return FindHitWidget(snapshot, screenPt);
        }

        protected override void OnMouseMove(MouseEventArgs e)
        {
            if(_sharedPresentation!=null)return;
            base.OnMouseMove(e);
            Point screenPt = this.PointToScreen(e.Location);
            if (_worldPointerAuthority != null)
            {
                DispatchFallbackPointer(0x0200, screenPt);
                return;
            }
            INativeHudWidget hit = HitTestScreen(screenPt);
            MouseEventArgs screenArgs = new MouseEventArgs(e.Button, e.Clicks, screenPt.X, screenPt.Y, e.Delta);
            if (hit != _lastHoverWidget)
            {
                if (_lastHoverWidget != null)
                    try { _lastHoverWidget.OnMouseEvent(screenArgs, MouseEventKind.Leave); }
                    catch (Exception ex) { LogManager.Log("[NativeHud] widget Leave throw: " + ex.Message); }
                if (hit != null)
                    try { hit.OnMouseEvent(screenArgs, MouseEventKind.Enter); }
                    catch (Exception ex) { LogManager.Log("[NativeHud] widget Enter throw: " + ex.Message); }
                _lastHoverWidget = hit;
            }
            if (hit != null)
                try { hit.OnMouseEvent(screenArgs, MouseEventKind.Move); }
                catch (Exception ex) { LogManager.Log("[NativeHud] widget Move throw: " + ex.Message); }
        }

        protected override void OnMouseLeave(EventArgs e)
        {
            base.OnMouseLeave(e);
            if (_worldPointerAuthority != null)
            {
                // A dedicated drag handle can retain a real native capture outside
                // the window. Ordinary presses must still match at the next edge.
                if (!Capture) _fallbackHudInput?.Cancel("hud_pointer_left");
                return;
            }
            if (_lastHoverWidget != null)
            {
                try { _lastHoverWidget.OnMouseEvent(new MouseEventArgs(MouseButtons.None, 0, 0, 0, 0), MouseEventKind.Leave); }
                catch (Exception ex) { LogManager.Log("[NativeHud] widget Leave throw: " + ex.Message); }
                _lastHoverWidget = null;
            }
        }

        // 跟踪 left-button down 命中的 widget，只在 Up 命中同 widget 时合成 Click。
        // 这样防止"按下 widget A 拖到 widget B 松开 → A 或 B 误触发 Click"——
        // 尤其是退出确认这种 destructive 操作必须按下/松开匹配。
        private INativeHudWidget _leftDownWidget;

        protected override void OnMouseDown(MouseEventArgs e)
        {
            if(_sharedPresentation!=null)return;
            base.OnMouseDown(e);
            Point screenPt = this.PointToScreen(e.Location);
            INativeHudWidget hit = HitTestScreen(screenPt);
            if (_worldPointerAuthority != null)
            {
                if (e.Button != MouseButtons.Left) return;
                if (FocusTrace.Enabled) _focusGesture = FocusTrace.HudDown(screenPt, Handle, hit?.GetType().Name);
                using (FocusTrace.Enabled ? FocusTrace.UseGesture(_focusGesture) : null)
                    DispatchFallbackPointer(0x0201, screenPt);
                if (FallbackPointerAvailable && _fallbackHudInput?.IsPressed == true) Capture = true;
                return;
            }
            if (e.Button == MouseButtons.Left)
            {
                _leftDownWidget = hit;
                if (FocusTrace.Enabled)
                    _focusGesture = FocusTrace.HudDown(screenPt, Handle, hit?.GetType().Name);
            }
            if (hit == null) return;
            try
            {
                using (FocusTrace.Enabled ? FocusTrace.UseGesture(_focusGesture) : null)
                    hit.OnMouseEvent(new MouseEventArgs(e.Button, e.Clicks, screenPt.X, screenPt.Y, e.Delta), MouseEventKind.Down);
            }
            catch (Exception ex) { LogManager.Log("[NativeHud] widget Down throw: " + ex.Message); }
        }

        protected override void OnMouseUp(MouseEventArgs e)
        {
            if(_sharedPresentation!=null)return;
            _handlingMouseUp = true;
            try
            {
                base.OnMouseUp(e);
                Point screenPt = this.PointToScreen(e.Location);
                INativeHudWidget hit = HitTestScreen(screenPt);
                INativeHudWidget downWidget = _leftDownWidget;
                if (FocusTrace.Enabled) FocusTrace.Record("hud.up", new {
                    receiver = Handle.ToInt64(), screenPt, widget = hit?.GetType().Name,
                    downWidget = downWidget?.GetType().Name, windows = FocusWindowSnapshot.At(screenPt) }, _focusGesture);

                if (_worldPointerAuthority != null)
                {
                    if (e.Button == MouseButtons.Left)
                    {
                        using (FocusTrace.Enabled ? FocusTrace.UseGesture(_focusGesture) : null)
                            DispatchFallbackPointer(0x0202, screenPt);
                        if (Capture) Capture = false;
                    }
                    return;
                }

                if (e.Button == MouseButtons.Left
                    && (hit == null || (downWidget != null && hit != downWidget)))
                {
                    CancelPointerGesture("up_widget_mismatch");
                    return;
                }

                if (e.Button == MouseButtons.Left) _leftDownWidget = null;
                if (hit == null) return;
                MouseEventArgs sArgs = new MouseEventArgs(
                    e.Button, e.Clicks, screenPt.X, screenPt.Y, e.Delta);
                try { hit.OnMouseEvent(sArgs, MouseEventKind.Up); }
                catch (Exception ex) { LogManager.Log("[NativeHud] widget Up throw: " + ex.Message); }
                // Form 的 OnMouseClick 在 Down/Up 同一控件时才 fire。仿此语义：仅当 Up widget == Down widget 才派发 Click。
                // widget 内部如需 button-level 匹配（e.g. SafeExitPanel 的取消/退出），自行用 Down/Up 跟踪 _downIndex。
                if (e.Button == MouseButtons.Left && hit == downWidget)
                {
                    try
                    {
                        using (FocusTrace.Enabled ? FocusTrace.UseGesture(_focusGesture) : null)
                            hit.OnMouseEvent(sArgs, MouseEventKind.Click);
                    }
                    catch (Exception ex) { LogManager.Log("[NativeHud] widget Click throw: " + ex.Message); }
                }
            }
            finally { _handlingMouseUp = false; _focusGesture = null; }
        }

        private void DispatchFallbackPointer(int message, Point screen)
        {
            var input = FallbackHudInput;
            try { input.Dispatch(message, screen, 0, input.HitTest(screen)); }
            catch (Exception error)
            {
                input.Cancel("hud_fallback_dispatch_failed");
                LogManager.Log("[NativeHud] fallback input failed: " + error.Message);
            }
        }

        #endregion

        #region INotchSink / IToastSink — Phase 1 silent stub

        // Phase 3 由 NotchWidget / ToastWidget 接管这些方法（widget 持状态、NativeHud 仅做调度）。
        // Phase 1 silent no-op，避免 socket worker 调用时抛异常。

        /// <summary>
        /// 已有 native consumer 订阅此 category？供 CompositeNotchSink 路由：native 处理的 category
        /// 不再 forward 给 webOverlay，避免双重显示（如 N combo|... 同时弹 ComboWidget 命中条 + 通用通知行）。
        /// NotchWidget 注册后视为通用通知 sink（处理所有 category），整路 webOverlay 兜底跳过。
        /// </summary>
        public bool HasNoticeConsumerFor(string category)
        {
            if (string.IsNullOrEmpty(category)) return false;
            if (_notchWidget != null) return true;
            if (_notchNoticeConsumerCount == 0) return false;
            lock (_widgetsLock) { return _registeredNoticeCategories.Contains(category); }
        }

        public void AddNotice(string category, string text, Color accentColor)
        {
            // 路由：
            //   1. INotchNoticeConsumer fan-out（如 ComboWidget 处理 N combo|...）—— 类别精确订阅
            //   2. NotchWidget 通用通知 sink（接收 INotchNoticeConsumer 未订阅的 category）—— 兜底
            // ⚠ 同一 category 不能两条同时收：ComboWidget 已渲染命中条时 NotchWidget 不再渲染
            //   通用通知行，避免双重显示。
            if (string.IsNullOrEmpty(category)) return;
            NotchWidget nw = _notchWidget;
            bool hasCategoryConsumer = false;
            if (_notchNoticeConsumerCount > 0)
            {
                lock (_widgetsLock) { hasCategoryConsumer = _registeredNoticeCategories.Contains(category); }
            }
            if (nw == null && !hasCategoryConsumer) return;
            if (!this.IsHandleCreated) return;
            string capCategory = category;
            string capText = text ?? "";
            Color capColor = accentColor;
            bool capHasCategory = hasCategoryConsumer;
            NotchWidget capNw = nw;
            try
            {
                this.BeginInvoke(new Action(delegate
                {
                    if (capHasCategory) DispatchNotchNoticeToWidgets(capCategory, capText, capColor);
                    if (capNw != null && !capHasCategory)
                    {
                        try { capNw.AddNotice(capCategory, capText, capColor); }
                        catch (Exception ex) { LogManager.Log("[NativeHud] notchWidget Notice throw: " + ex.Message); }
                    }
                }));
            }
            catch { }
        }

        private void DispatchNotchNoticeToWidgets(string category, string text, Color accentColor)
        {
            INativeHudWidget[] widgetSnapshot;
            lock (_widgetsLock) { widgetSnapshot = _widgets.ToArray(); }
            for (int i = 0; i < widgetSnapshot.Length; i++)
            {
                INotchNoticeConsumer consumer = widgetSnapshot[i] as INotchNoticeConsumer;
                if (consumer == null) continue;
                IEnumerable<string> cats = consumer.NoticeCategories;
                if (cats == null) continue;
                bool match = false;
                foreach (string c in cats)
                {
                    if (string.Equals(c, category, StringComparison.Ordinal)) { match = true; break; }
                }
                if (!match) continue;
                try { consumer.OnNotchNotice(category, text, accentColor); }
                catch (Exception ex) { LogManager.Log("[NativeHud] widget Notice throw: " + ex.Message); }
            }
        }

        /// <summary>
        /// 测试钩子（InternalsVisibleTo("Launcher.Tests")）：从 widget 集合构造 category union；
        /// 与 Add/RemoveWidget 内重建逻辑共享语义，独立可测。
        /// </summary>
        internal static HashSet<string> BuildNoticeCategorySet(IEnumerable<INativeHudWidget> widgets)
        {
            HashSet<string> result = new HashSet<string>(StringComparer.Ordinal);
            if (widgets == null) return result;
            foreach (INativeHudWidget w in widgets)
            {
                INotchNoticeConsumer notice = w as INotchNoticeConsumer;
                if (notice == null) continue;
                IEnumerable<string> cats = notice.NoticeCategories;
                if (cats == null) continue;
                foreach (string c in cats)
                {
                    if (!string.IsNullOrEmpty(c)) result.Add(c);
                }
            }
            return result;
        }

        public void SetStatusItem(string id, string label, string subLabel, Color accentColor)
        {
            NotchWidget nw = _notchWidget;
            if (nw == null) return;
            if (!this.IsHandleCreated) { try { nw.SetStatusItem(id, label, subLabel, accentColor); } catch { } return; }
            string capId = id;
            string capLabel = label;
            string capSub = subLabel;
            Color capColor = accentColor;
            try
            {
                this.BeginInvoke(new Action(delegate
                {
                    if (_notchWidget != null) _notchWidget.SetStatusItem(capId, capLabel, capSub, capColor);
                }));
            }
            catch { }
        }

        public void ClearStatusItem(string id)
        {
            NotchWidget nw = _notchWidget;
            if (nw == null) return;
            if (!this.IsHandleCreated) { try { nw.ClearStatusItem(id); } catch { } return; }
            string capId = id;
            try
            {
                this.BeginInvoke(new Action(delegate
                {
                    if (_notchWidget != null) _notchWidget.ClearStatusItem(capId);
                }));
            }
            catch { }
        }

        void INotchSink.SetReady()
        {
            // Lifecycle.SetReady（首帧准入 + RecomputeBounds）。
            // NotchWidget 不需要单独 SetReady：rows/queue 在构造期就可接收，render 由 NativeHud 整体调度。
            this.SetReady();
        }

        public void AddMessage(string text)
        {
            // ToastWidget 路由：Program.cs 装配时注册 ToastWidget 承载 toast 渲染。
            // 未注册时（装配窗口期）静默丢弃，与旧 silent stub 行为一致。
            ToastWidget tw = _toastWidget;
            if (tw == null) return;
            if (text == null) return;
            if (!this.IsHandleCreated)
            {
                // handle 未建期间直接走 widget 内 _earlyBuffer 早期缓冲
                tw.AddMessage(text);
                return;
            }
            string capText = text;
            try
            {
                this.BeginInvoke(new Action(delegate
                {
                    if (_toastWidget != null) _toastWidget.AddMessage(capText);
                }));
            }
            catch { }
        }

        void IToastSink.SetReady()
        {
            this.SetReady();
            ToastWidget tw = _toastWidget;
            if (tw == null) return;
            if (!this.IsHandleCreated)
            {
                tw.SetReady();
                return;
            }
            if (this.InvokeRequired)
            {
                try { this.BeginInvoke(new Action(delegate { tw.SetReady(); })); } catch { }
                return;
            }
            tw.SetReady();
        }

        #region IStageObjectiveSink

        public void ApplyStageLocation(StageLocationSnapshot location) => _stageHubWidget?.ApplyStageLocation(location);

        public void ApplyWaveUpdate(StageWaveSnapshot wave)
        {
            _stageHubWidget?.ApplyWaveUpdate(wave);
        }

        public void SetStageObjective(StageSecondaryObjective objective) => _stageHubWidget?.SetStageObjective(objective);

        public void ClearWave()
        {
            _stageHubWidget?.ClearWave();
        }

        public void UpsertTimerPool(string id, int remainingSeconds, string label)
        {
            _stageHubWidget?.UpsertTimerPool(id, remainingSeconds, label);
        }

        public void ClearTimerPool(string id)
        {
            _stageHubWidget?.ClearTimerPool(id);
        }

        public void ClearAllTimerPools()
        {
            _stageHubWidget?.ClearAllTimerPools();
        }

        public void ResetOnDisconnect()
        {
            _stageHubWidget?.ResetOnDisconnect();
        }

        #endregion

        #endregion

        protected override void OnPositionChanged()
        {
            // Owner / anchor 移动时，widget 的 ScreenBounds 通常通过 BoundsOrVisibilityChanged 已 fire；
            // 但 anchor resize 也可能不触发 widget event（widget 可能基于绝对 anchor 锚点计算），
            // 故主动重算一次 union 与窗口位置。
            RecomputeBounds();
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing && !_hudRetired)
            {
                // StageMotion and Dialogue can raise bounds changes from Dispose.
                // Retire first, before callbacks or any GDI resources are released.
                _hudRetired = true;
                _ready = _renderPending = _authorityPending = _authorityPosted = false;
                if (_requireVisibleGamePanel) _anchor.VisibleChanged -= OnGamePanelVisibilityChanged;
                INativeHudWidget[] widgetSnapshot;
                lock (_widgetsLock)
                {
                    widgetSnapshot = _widgets.ToArray();
                    _widgets.Clear();
                    _tooltipBandWidgets.Clear();
                }
                foreach (var widget in widgetSnapshot) UnsubscribeWidget(widget);
                CancelPointerGesture("hud_disposed");
                DisposeSharedPresentation();
                DisposeFocusInputProbe();
                if (_animTick != null) { _animTick.Stop(); _animTick.Dispose(); _animTick = null; }
                if (_renderCoalesceTimer != null) { _renderCoalesceTimer.Stop(); _renderCoalesceTimer.Dispose(); _renderCoalesceTimer = null; }
                Bitmap composed = System.Threading.Interlocked.Exchange(
                    ref _composedBitmap,
                    null);
                if (composed != null) composed.Dispose();
                // widget 持有的实例 GDI handle（如 RightContextWidget._fontX / ComboWidget._scaledX）
                // 走 IDisposable 主动释放；不依赖 finalizer 延迟回收。
                for (int i = 0; i < widgetSnapshot.Length; i++)
                {
                    IDisposable d = widgetSnapshot[i] as IDisposable;
                    if (d != null) { try { d.Dispose(); } catch { } }
                }
            }
            base.Dispose(disposing);
        }
    }
}
