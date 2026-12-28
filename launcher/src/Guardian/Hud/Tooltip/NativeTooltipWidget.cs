using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.Windows.Forms;
using CF7Launcher.Guardian.Hud.Loot;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Guardian.Hud.Tooltip
{
    /// <summary>
    /// Native tooltip 渲染单元（COMMON 桥协议 v1 kind:"tooltip"）。
    ///
    /// 生命周期由 host 接入：
    ///   NativeInteractionTask 收到 tooltip.show → Show(payload)；
    ///   tooltip.hide → Hide(requestId)（仅清匹配实例，迟到 hide 不动新实例）；
    ///   场景切换 / 断线 / panel suspend / task reset → Reset()。
    ///
    /// 视觉权威 = 迁移前 Web（launcher/web/modules/tooltip.js +
    /// css/panels/foundation-*.css 的 .flash-tt-* / --tt-* token）；
    /// 2026-10 改版（用户口径，对齐卡牌项目注释框）：面板底 = 半透明黑 80%
    /// + 1px 白描边、icon 普通混合、role:"sub" 段渲染为主面板下方堆叠子框，
    /// Web --tt-grad-top/--tt-grad-bot/--tt-border/--tt-icon-blend 同步。
    /// 12px YaHei、行高 1.25、scale=clientH/864 不变。
    /// NPC 菜单等其他 HUD 不在本类范围，仍可用 NativeHud 风格。
    ///
    /// 淡入淡出期间（0.5s）才索取 16ms tick，到位即停；其余时刻静止不逐帧：
    /// 鼠标移动合并为一次定位，位置未变不重绘。
    /// 命中策略：pinned 在框内参与命中（× 关闭）；simple/dense 恒不命中。
    /// 滚轮：实现 INativeHudWheelConsumer——pinned 框内消费并滚动（未滚也消费，
    /// 防穿透到游戏缩放）；simple/dense 不消费（不阻断下层输入）。host 若需 dense
    /// 长文滚动，可经 ScrollByLines/TryScrollAt 主动转发。
    /// 宿主压隐：实现 INativeHudSuppressionAware——panel_suspend/owner_hidden 时
    /// 就地终结会话（pinned 先报 DismissRequested 再清，simple/dense 直接清）。
    /// </summary>
    public sealed class NativeTooltipWidget : INativeHudWidget, INativeHudPointerSnapshot,
        INativeHudSuppressionAware, INativeHudWheelConsumer,
        ITooltipInspectionProjection, IDisposable
    {
        private const float StageW = 1024f;
        private const float StageH = 576f;

        // Web overlay 设计高（overlay.css --cf7-overlay-scale: innerHeight/864）
        private const float WebDesignHeight = 864f;
        private const float WebMinScale = 0.25f;

        // Web 字体角色：web.workbench.body = Microsoft YaHei → sans-serif
        // （#panel-tooltip 继承 overlay 的 "Microsoft YaHei","Segoe UI",sans-serif；
        //   native.hud.body 是衬线 Source Han Serif，属于 NativeHud 风格，不用于 tooltip）
        private const string TooltipFontRole = "web.workbench.body";

        // 字号（CSS px，×scale 后为物理 px）
        private const float BodyFontBase = 12f;
        private const float PinnedTitleFontBase = 11f;
        private const float PinnedKeycapFontBase = 9f;
        private const float PinnedCloseFontBase = 16f;

        // ---- Web 视觉 token（--tt-*，迁移前基线值）----
        // 2026-10 视觉合同改版（对齐卡牌项目注释框口径）：面板底 = 深灰约 76%，
        // 描边 = 1px 白；Web 端 --tt-grad-top/--tt-grad-bot/--tt-border 同步改。
        private static readonly Color PanelBg = Color.FromArgb(194, 32, 32, 32);     // rgba(32,32,32,.76)
        private static readonly Color PanelBorder = Color.FromArgb(255, 255, 255);   // #fff 1px
        private static readonly Color TextDefault = Color.White;                     // --tt-text
        private static readonly Color Divider = Color.FromArgb(51, 255, 255, 255);   // rgba(255,255,255,.20)
        // 黑色 80% 底退役，滚动条皮肤/检视壳的混色基色同步改灰。
        private static readonly Color ScrollTrack = Color.FromArgb(189, 32, 32, 32); // mix(深灰,74%,transparent)
        private static readonly Color ScrollThumb = Color.FromArgb(226, 112, 112, 112);   // mix(#fff 44%,黑)
        private static readonly Color ScrollThumbBorder = Color.FromArgb(212, 41, 41, 41);// mix(#fff 16%,黑)

        // 2026-10 二轮改版新增：
        //   插条文字用 UI 现成的思源宋体（web.workbench.title 同源 face），
        //   黑字 85% 不透明度；淡入淡出走 16ms 动画 tick（见 WantsAnimationTick）。
        private const string RailFontRole = "web.workbench.title";
        private static readonly Color MotionRailFill = Color.FromArgb(162, 236, 229);
        private static readonly Color RailFill = Color.FromArgb(255, 255, 255);   // 白色条体
        private static readonly Color RailText = Color.FromArgb(217, 0, 0, 0);    // 黑字 85%

        // ---- 淡入淡出（用户口径：整体 0.5s；子框淡入更慢，但必须与主框同时消失）----
        private const int FadeInMs = 500;             // 主框（含插条/弹夹行）淡入
        private const int FadeOutMs = 500;            // 统一淡出窗口
        private const float SubRevealFactor = 1.35f;  // 首个子框淡入时长 = 主框 ×1.35
        private const float SubRevealStep = 0.15f;    // 每多一个子框再慢 15%

        // pinned shell 视觉（color-mix 展开，底 #0b1115）
        private static readonly Color ShellGradTop = Color.FromArgb(244, 9, 13, 16);   // mix(黑 22%,track)
        private static readonly Color ShellGradBot = Color.FromArgb(235, 7, 10, 13);   // mix(黑 40%,track)
        private static readonly Color ShellBorder = Color.FromArgb(82, 255, 255, 255); // mix(text 32%)
        private static readonly Color ShellShadow = Color.FromArgb(122, 11, 17, 21);   // mix(track 48%)
        private static readonly Color HeaderBg = Color.FromArgb(97, 11, 17, 21);       // mix(track 38%)
        private static readonly Color HeaderSep = Color.FromArgb(56, 255, 255, 255);   // mix(text 22%)
        private static readonly Color KeycapBorder = Color.FromArgb(66, 255, 255, 255);// mix(text 26%)
        private static readonly Color KeycapText = Color.FromArgb(153, 255, 255, 255); // --tt-dim 60%
        private static readonly Color CloseBorder = Color.FromArgb(71, 255, 255, 255); // mix(text 28%)
        private static readonly Color CloseBg = Color.FromArgb(15, 255, 255, 255);     // mix(text 6%)
        private static readonly Color IconPlaceholderBg = Color.FromArgb(8, 255, 255, 255); // rgba(255,255,255,.03)

        // dense 检视状态条（tokens.css --wb-semantic-*；--tt-status-bg 随 grad-bot 落黑）
        private static readonly Color InspPending = Color.FromArgb(255, 229, 166, 77); // #e5a64d warning
        private static readonly Color InspAccept = Color.FromArgb(255, 120, 188, 115); // #78bc73 success
        private static readonly Color InspStatusBg = Color.FromArgb(255, 7, 10, 13);  // --tt-status-bg（黑底）
        private const int InspDelayMs = 1000;             // --wb-motion-busy = 默认检视停顿时长

        private readonly Control _anchor;
        private readonly FlashCoordinateMapper _mapper;
        private readonly LootIconCatalog _icons; // 可空：缺 catalog 时 icon 占位
        // 宿主窗口 DPI 缩放（物理 px / 视口 CSS px）：缺省每次布局读 anchor.DeviceDpi；
        // parity fixture / 测试可注入确定性值覆盖 1/1.25/1.5 等档。
        private readonly Func<float> _dpiScaleProvider;
        private readonly Func<float> _visualScaleProvider;

        private NativeTooltipDocument _doc;
        private NativeTooltipLayout.Plan _plan;
        private Rectangle _placedRect;      // 屏幕坐标
        private string _lockedSide;
        private Point _anchorScreen;
        private Rectangle _placementAnchorRect;
        private bool _anchorValid;
        private Point? _livePointer;
        private Point _pendingPointer;
        private string _pendingPointerRequest;
        private readonly Timer _pointerMoveTimer;
        private int _offsetPx;
        private bool _closePressed;
        private float _lastLayoutScale = -1f;
        private float _lastDpiScale = -1f;
        private NativeTooltipLayout.LayoutOptions _layoutOptions = NativeTooltipLayout.LayoutOptions.Default;

        internal NativeTooltipLayout.LayoutOptions LayoutOptions
        {
            get => _layoutOptions;
            set
            {
                var next = value ?? NativeTooltipLayout.LayoutOptions.Default;
                if (ReferenceEquals(_layoutOptions, next)) return;
                _layoutOptions = next;
                InvalidateLayout();
            }
        }
        private int _lastVpW, _lastVpH;
        private Rectangle? _ownerBounds;

        // 检视投影（input 侧 TooltipInspectionController 每 tick 推送；
        // 与 web data-inspection-state 同值："idle"/"scan"/"pending"/"inspect"）
        private string _inspectionState = "idle";
        private int _inspectionRemainingMs;

        private Font _fontBody;
        private Font _fontBold;
        private Font _fontHeaderTitle;
        private Font _fontKeycap;
        private Font _fontClose;
        private float _lastFontScale = -1f;
        // run 级样式字体缓存（斜体/下划线/fontSize/fontFace），key=role|px|style
        private readonly Dictionary<string, Font> _styledFonts =
            new Dictionary<string, Font>(StringComparer.Ordinal);
        private readonly StringFormat _textFormat;
        // 测量画布：与 Paint 同一 GDI+ 文本管线（DrawString/MeasureString 一致），
        // 不得用 TextRenderer（GDI）——两套度量宽度不同会系统性错行。
        private Bitmap _measureBmp;
        private Graphics _measureG;

        // icon 缩放缓存：key=icon|WxH，字典 + 插入序，超过上限逐出最旧条目
        // （主图标/弹夹图标/插件图标同帧并存，单槽会互相逐出→每帧重建）。
        private readonly Dictionary<string, Bitmap> _iconScaled =
            new Dictionary<string, Bitmap>(StringComparer.Ordinal);
        private readonly List<string> _iconScaledOrder = new List<string>();
        private const int IconScaledCap = 32;
        private const int DetailIconMinPx = 96;

        // ---- 淡入淡出状态机（0=静止/完全不透明，1=淡入，2=淡出）----
        private int _fadePhase;
        private int _fadeElapsedMs;
        private int _fadeElements;
        private float[] _fadeFrom;
        /// <summary>当前绘制组的 alpha（0..1）；Paint 逐组设置，绘制原语按它缩放颜色。</summary>
        private float _paintAlpha = 1f;

        internal event Action PointerMoved;
        internal event Action ReadingGeometryChanged;
        private bool _notifyingReadingGeometry;
        public event EventHandler BoundsOrVisibilityChanged;
        public event EventHandler RepaintRequested;
        public event EventHandler AnimationStateChanged;

        /// <summary>pinned × 关闭请求；参数 = 当前 requestId。host 可转发为 nativeInteractionCancel 或直接 Hide。</summary>
        public event Action<string> DismissRequested;

        public NativeTooltipWidget(Control anchor) : this(anchor, null) { }

        public NativeTooltipWidget(Control anchor, LootIconCatalog icons)
            : this(anchor, icons, null) { }

        /// <param name="dpiScaleProvider">
        /// 宿主窗口 DPI 缩放（物理 px / CSS px = DeviceDpi/96f）的可注入来源；
        /// 每次 EnsureLayout 重读，null → 默认读 anchor.DeviceDpi/96f。
        /// parity fixture / 测试用其覆盖 1/1.25/1.5 等档位做确定性对照。
        /// </param>
        /// <param name="visualScaleProvider">可选的宿主视觉缩放；为空时沿用窗口高度缩放。</param>
        public NativeTooltipWidget(Control anchor, LootIconCatalog icons,
            Func<float> dpiScaleProvider, Func<float> visualScaleProvider = null)
        {
            if (anchor == null) throw new ArgumentNullException("anchor");
            _anchor = anchor;
            _icons = icons;
            _dpiScaleProvider = dpiScaleProvider;
            _visualScaleProvider = visualScaleProvider;
            _mapper = new FlashCoordinateMapper(anchor, StageW, StageH);
            // 与浏览器帧调度同样合并连续移动；hook 中只存样本，不测字、不绘制。
            _pointerMoveTimer = new Timer { Interval = 16 };
            _pointerMoveTimer.Tick += delegate { FlushPointerMove(); };
            _textFormat = new StringFormat(StringFormat.GenericTypographic)
            {
                FormatFlags = StringFormatFlags.NoWrap | StringFormatFlags.NoClip,
                Trimming = StringTrimming.None
            };
            EnsureFonts(1f);
            _anchor.Resize += delegate { InvalidateLayout(); };
        }

        #region 公开状态（host / 测试检查点）

        /// <summary>
        /// 淡出中（_fadePhase==2）的框只是视觉残影，逻辑会话在发起 hide/cancel 那一刻
        /// 就算结束 —— 与下面 OwnerScreenBounds 用的是同一条约定。少了它，HUD 资源注释
        /// 状态机、取消探针与 pinned 关闭的"本地同步终结"会在整个淡出窗口里把已关闭的
        /// 会话当成还在。绘制路径直接读 _doc 字段，不受这里影响。
        /// </summary>
        private bool SessionLive { get { return _doc != null && _fadePhase != 2; } }

        public string CurrentRequestId { get { return SessionLive ? _doc.RequestId : null; } }
        public string CurrentSceneId { get { return SessionLive ? _doc.SceneId : null; } }
        public string CurrentOwner { get { return SessionLive ? _doc.Owner : null; } }
        public long CurrentRevision { get { return SessionLive ? _doc.Revision : 0; } }
        public NativeTooltipDocument ActiveDocument { get { return SessionLive ? _doc : null; } }
        public bool Scrollable { get { return _plan != null && _plan.DescScrollable; } }
        public int ScrollOffsetPx => _offsetPx;
        public int MaxScrollOffsetPx => _plan?.MaxOffsetPx ?? 0;
        public int ScrollLineOffset => (int)Math.Ceiling(_offsetPx / (double)Math.Max(1, _plan?.LineHeightPx ?? 1));
        public int MaxScrollLine { get { return _plan != null ? _plan.MaxScrollLine : 0; } }
        /// <summary>测试/诊断用：当前排版计划（内部类型，经 InternalsVisibleTo 暴露给 Launcher.Tests）。</summary>
        internal NativeTooltipLayout.Plan ActivePlan { get { return _plan; } }
        internal Rectangle PlacedRect { get { return _placedRect; } }
        // Local Player HUD inspection shares its chassis palette. Remote item tooltips
        // keep the authored Flash theme and its existing parity contract.
        internal bool UseHudChrome { get; set; }

        /// <summary>
        /// host 可传现役 owner 命中区（屏幕坐标，如 shop 槽位矩形）。
        /// 非 pinned 滚轮消费优先按它判定：设置后仅在指针位于 owner bounds 内时
        /// dense+Scrollable 才消费滚轮；缺省时退化为 Flash 客户区（anchor client
        /// 屏幕矩形）内才消费——root 约定 ownerRect 缺失至少限定客户区，不全屏吞轮。
        /// </summary>
        public Rectangle? OwnerScreenBounds
        {
            get
            {
                // 淡出中的会话已经结束：不再向 controller 提供 owner 命中区，
                // 否则滚轮会在看不见的框上继续被消费（host 仲裁据此判定）。
                if (_fadePhase == 2) return null;
                if (_ownerBounds.HasValue) return _ownerBounds;
                // AS2 hover 会话由 requestId + hide 管理，旧入口未提供槽位矩形。
                // 必须把同一客户区兜底暴露给 controller；只在 widget 的直接
                // TryScrollAt 路径兜底会让真实 hook 仲裁永远因 null 拒绝滚轮。
                if (_doc == null || _anchor.IsDisposed || _fadePhase == 2) return null;
                if (_doc.AnchorRect.HasValue && !_placementAnchorRect.IsEmpty) return _placementAnchorRect;
                Rectangle bounds = AnchorScreenClientRect();
                return bounds.Width > 0 && bounds.Height > 0 ? bounds : (Rectangle?)null;
            }
            set { _ownerBounds = value; }
        }

        #endregion

        #region 生命周期 API（host 调用，UI 线程）

        /// <summary>
        /// 处理 tooltip.show payload。同 requestId 重复 show = 内容/锚点刷新（保留滚动）；
        /// 不同 requestId = 替换当前实例；同 requestId 且 revision 低于当前 = 迟到，拒绝。
        /// </summary>
        public bool Show(JObject payload)
        {
            NativeTooltipDocument doc = NativeTooltipDocument.FromPayload(payload);
            if (doc == null || !doc.HasContent) return false;

            bool sameInstance = _doc != null
                && doc.RequestId != null
                && string.Equals(_doc.SceneId, doc.SceneId, StringComparison.Ordinal)
                && string.Equals(_doc.Owner, doc.Owner, StringComparison.Ordinal)
                && string.Equals(_doc.RequestId, doc.RequestId, StringComparison.Ordinal);
            if (sameInstance && doc.Revision < _doc.Revision) return false; // 迟到 revision

            _doc = doc;
            if (!sameInstance)
            {
                _offsetPx = 0;
                _livePointer = null;
                CancelPointerMove();
            }
            _closePressed = false;
            _lockedSide = sameInstance ? _lockedSide : null;

            EnsureLayout(true);
            // 新会话从 0 淡入；同实例刷新保留当前淡入进度（异步完整文档到达时继续完成淡入），
            // 仅当正在淡出被再次激活时直接回到完全不透明，避免连续 hover 闪烁。
            if (!sameInstance) BeginReveal();
            else if (_fadePhase == 2) { _fadePhase = 0; _fadeFrom = null; RaiseAnimationState(); }
            FireBounds();
            FireRepaint();
            return true;
        }

        /// <summary>物理鼠标观察入口：不消费输入；同一帧仅处理最新坐标。</summary>
        internal void QueuePointerMove(int screenX, int screenY)
        {
            if (_fadePhase == 2) return;
            if (!Visible || _doc.Profile == NativeTooltipProfile.Pinned) return;
            _pendingPointer = new Point(screenX, screenY);
            _pendingPointerRequest = _doc.RequestId;
            if (!_pointerMoveTimer.Enabled) _pointerMoveTimer.Start();
        }

        internal void FlushPointerMove()
        {
            _pointerMoveTimer.Stop();
            if (_fadePhase == 2) return;
            string request = _pendingPointerRequest;
            _pendingPointerRequest = null;
            if (!Visible || !string.Equals(request, _doc.RequestId, StringComparison.Ordinal)
                || _doc.Profile == NativeTooltipProfile.Pinned) return;
            Point pointer = _pendingPointer;
            if (!AnchorScreenClientRect().Contains(pointer)) return;
            // 元素锚保持位置稳定；owner leave 仍由 AS2 hide 终结，不拖动旧图标的注释。
            if (_doc.AnchorRect.HasValue && !_placementAnchorRect.Contains(pointer)) return;
            // simple 保留进入浮层阅读的过桥行为；dense 继续避让，浮层不命中。
            if (_doc.Profile == NativeTooltipProfile.Simple && _placedRect.Contains(pointer)) return;
            if (_livePointer.HasValue && _livePointer.Value == pointer) return;
            _livePointer = pointer;
            Rectangle before = _placedRect;
            EnsureLayout(false);
            if (_placedRect != before)
            {
                FireBounds();
                FireRepaint();
            }
            // 刷新检视控制器的几何快照，simple 滚轮/过桥不继续命中旧位置。
            Action moved = PointerMoved;
            if (moved != null) moved();
        }

        private void CancelPointerMove()
        {
            _pointerMoveTimer.Stop();
            _pendingPointerRequest = null;
        }

        /// <summary>仅清 requestId 精确匹配的当前实例；不匹配返回 false 不动显示。
        /// 命中后不立即消失，而是进入共享淡出窗口（动画期间仍保持 Visible 供合成）。</summary>
        public bool Hide(string requestId)
        {
            if (_doc == null || requestId == null) return false;
            if (!string.Equals(_doc.RequestId, requestId, StringComparison.Ordinal)) return false;
            if (_fadePhase != 2) BeginFadeOut();
            return true;
        }

        /// <summary>宿主生命周期 reset：无条件全清。</summary>
        public void Reset()
        {
            if (_doc == null && _plan == null) return;
            Clear();
        }

        /// <summary>
        /// ITooltipInspectionProjection：input 侧 TooltipInspectionController 的
        /// 每 tick 视觉投影（web setInspectionState / ensureInspectionStatus）。
        /// dense + "pending"/"inspect" 在 tip 顶部绘制检视状态条：
        ///   pending = 23px 文案条 + 72px 进度槽（随 remainingMs 推进）；
        ///   inspect = 稳态折叠的 2px accent 细条（web 约 1.2s 后 collapse）；
        ///   "scan"/"idle" = 无条。状态切换改变 tip 尺寸 → 重排；其余仅重绘。
        /// </summary>
        public void SetInspectionState(string state, int remainingMs)
        {
            if (_fadePhase == 2) return;   // 淡出中的框不再重排/重绘，尺寸动画中途改形会跳
            string s = state == NativeTooltipLayout.InspStatePending
                || state == NativeTooltipLayout.InspStateInspect
                || state == "scan" ? state : "idle";
            bool changed = s != _inspectionState;
            _inspectionState = s;
            _inspectionRemainingMs = Math.Max(0, remainingMs);
            if (!Visible) return;
            if (changed) InvalidateLayout();   // 条高变化 → tip 尺寸变 → 重排
            else FireRepaint();                // pending 进度推进仅重绘
        }

        /// <summary>测试/诊断：当前检视投影态（无会话时保持上次推送值）。</summary>
        internal string CurrentInspectionState { get { return _inspectionState; } }

        /// <summary>行级滚动（dense 由 host/owner 转发）。返回是否实际滚动。</summary>
        public bool ScrollByLines(int delta)
        {
            if (_plan == null || !_plan.DescScrollable) return false;
            return ScrollToOffset((long)_offsetPx + (long)delta * Math.Max(1, _plan.LineHeightPx));
        }

        internal bool ScrollToOffset(long offset)
        {
            int next = (int)Math.Clamp(offset, 0L, MaxScrollOffsetPx);
            if (next == _offsetPx) return false;
            _offsetPx = next;
            FireRepaint();
            return true;
        }

        /// <summary>
        /// 滚轮增量滚动（120 = 一格 ≈ 3 行）。pinned 需点在框内；非 pinned 在
        /// OwnerScreenBounds 已设置时需点在 owner 命中区内，否则由调用方担保上下文。
        /// </summary>
        public bool TryScrollAt(Point screenPt, int wheelDelta)
        {
            if (_doc == null || _plan == null || _fadePhase == 2) return false;
            if (_doc.Profile == NativeTooltipProfile.Pinned)
            {
                if (!_placedRect.Contains(screenPt)) return false;
            }
            else if (_ownerBounds.HasValue)
            {
                if (!_ownerBounds.Value.Contains(screenPt)) return false;
            }
            else if (!AnchorScreenClientRect().Contains(screenPt))
            {
                return false;
            }
            int notches = wheelDelta / 120;
            if (notches == 0) notches = wheelDelta > 0 ? 1 : -1;
            return ScrollByLines(-notches * 3);
        }

        #endregion

        #region INativeHudWheelConsumer / INativeHudSuppressionAware

        /// <summary>
        /// host 全局滚轮钩子路由。
        /// pinned：框内消费（滚到边界也消费，防穿透到游戏）。
        /// 非 pinned 且 DescScrollable：dense 长文显示期间滚轮转为本注释滚动——
        /// 浮层不吃命中（TryHitTest 仍 false），可见生命周期靠 AS2 onRollOut 收敛，
        /// 不要求先把指针移进浮层；host 提供 OwnerScreenBounds 时按真实 owner 命中判定。
        /// 其余情形（simple / dense 未溢出 / 框外）一律放行。
        /// </summary>
        public bool OnMouseWheel(Point screenPt, int wheelDelta)
        {
            if (_doc == null || _plan == null || _fadePhase == 2) return false;
            if (_doc.Profile == NativeTooltipProfile.Pinned)
            {
                if (!_placedRect.Contains(screenPt)) return false;
                TryScrollAt(screenPt, wheelDelta);
                return true;
            }
            if (!_plan.DescScrollable) return false;
            if (_ownerBounds.HasValue)
            {
                if (!_ownerBounds.Value.Contains(screenPt)) return false;
            }
            else if (!AnchorScreenClientRect().Contains(screenPt)) return false;
            TryScrollAt(screenPt, wheelDelta);
            return true;
        }

        /// <summary>
        /// 宿主整层压隐（panel_suspend / owner_hidden）：就地终结会话。
        /// pinned 先报 DismissRequested（host 决定是否发 nativeInteractionCancel）再清。
        /// </summary>
        public void OnHostSuppressed(string reason)
        {
            if (_doc == null) return;
            if (_doc.Profile == NativeTooltipProfile.Pinned)
            {
                Action<string> h = DismissRequested;
                if (h != null) h(_doc.RequestId);
            }
            Clear();
        }

        #endregion

        #region INativeHudWidget

        public Rectangle ScreenBounds
        {
            get
            {
                if (!Visible) return Rectangle.Empty;
                EnsureLayout(false);
                return _placedRect;
            }
        }

        public bool Visible { get { return _doc != null && _plan != null; } }

        /// <summary>仅淡入/淡出期间索取 16ms tick，静止后立刻交还给 host 停表。</summary>
        public bool WantsAnimationTick { get { return _fadePhase != 0; } }

        public void Tick(int deltaMs)
        {
            if (_fadePhase == 0) return;
            _fadeElapsedMs += deltaMs > 0 ? deltaMs : 0;
            if (_fadePhase == 2)
            {
                if (_fadeElapsedMs >= FadeOutMs) Clear(); // 归零：真正清会话并停表
                else FireRepaint();
                return;
            }
            bool done = _fadeElapsedMs >= LastRevealMs();
            if (done) { _fadePhase = 0; _fadeElapsedMs = 0; }
            FireRepaint();
            if (done) RaiseAnimationState();
        }

        public void Paint(Graphics g, float dpr, Point hudOrigin)
        {
            if (!Visible) return;
            EnsureLayout(false);
            if (_plan == null) return;
            float scale = CurrentScale();
            EnsureFonts(scale);

            int ox = _placedRect.X - hudOrigin.X;
            int oy = _placedRect.Y - hudOrigin.Y;
            NativeTooltipLayout.Plan plan = _plan;

            GraphicsState state = g.Save();
            try
            {
                g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
                g.SmoothingMode = SmoothingMode.None;
                // 主框组（intro/desc/icon/插条/弹夹行/检视条）共用元素 0 的透明度
                _paintAlpha = AlphaFor(0);
                if (_paintAlpha > 0f)
                {
                    if (plan.Pinned) PaintPinned(g, plan, ox, oy, scale);
                    else PaintFloating(g, plan, ox, oy, scale);
                }
            }
            finally { g.Restore(state); _paintAlpha = 1f; }
        }

        public bool TryHitTest(Point screenPt)
        {
            if (!Visible || _fadePhase == 2) return false;
            // 仅 pinned 参与命中；simple/dense 不吃任何鼠标（浮层不阻断游戏/面板输入）。
            if (_doc == null || _doc.Profile != NativeTooltipProfile.Pinned) return false;
            return _placedRect.Contains(screenPt);
        }

        public object CapturePointerTarget(Point screen) => TryHitTest(screen)
            ? (_doc,_doc.Revision,CloseHit(new Point(screen.X-_placedRect.X,screen.Y-_placedRect.Y))) : null;
        // Floating inspection scroll keeps its existing controller-owned probe;
        // it is not promoted to a clickable/scrollable world rectangle here.
        public object CaptureWheelTarget(Point screen) => TryHitTest(screen)?(_doc,_doc.Revision):null;
        public bool NeedsPointerClick => false;

        public void OnMouseEvent(MouseEventArgs e, MouseEventKind kind)
        {
            if (_doc == null || _plan == null || _fadePhase == 2
                || _doc.Profile != NativeTooltipProfile.Pinned) return;
            Point local = new Point(e.X - _placedRect.X, e.Y - _placedRect.Y);
            bool inClose = CloseHit(local);
            switch (kind)
            {
                case MouseEventKind.Down:
                    _closePressed = inClose;
                    break;
                case MouseEventKind.Up:
                case MouseEventKind.Click:
                    if (inClose && (_closePressed || kind == MouseEventKind.Click))
                    {
                        _closePressed = false;
                        Action<string> h = DismissRequested;
                        if (h != null) h(_doc.RequestId);
                    }
                    else _closePressed = false;
                    break;
                case MouseEventKind.Cancel:
                case MouseEventKind.Leave:
                    _closePressed = false;
                    break;
            }
        }

        #endregion

        #region 绘制

        /// <summary>浮动 tooltip（rich 骨架或 plain 文本框）。</summary>
        private void PaintFloating(Graphics g, NativeTooltipLayout.Plan plan,
            int ox, int oy, float scale)
        {
            // dense 检视状态条（_el 首子节点，位于面板上方；pointer-events:none）
            if (!plan.InspStrip.IsEmpty)
                PaintInspectionStrip(g, Offset(plan.InspStrip, ox, oy),
                    plan.InspState, scale);

            if (plan.Plain)
            {
                PaintFloatingMain(g, plan, ox, oy);
                return;
            }
            bool whole = plan.Target == NativeTooltipLayout.ReadingTarget.WholeRich;
            if (!whole) PaintFloatingMain(g, plan, ox, oy);
            Rectangle viewport = Offset(plan.ScrollViewportRect, ox, oy);
            GraphicsState reading = g.Save();
            try
            {
                g.SetClip(viewport, CombineMode.Intersect);
                int contentY = oy - _offsetPx;
                if (whole) PaintFloatingMain(g, plan, ox, contentY);
                Rectangle desc = Offset(plan.DescPanel, ox, contentY);
                if (!plan.DescPanel.IsEmpty && g.IsVisible(desc))
                {
                    _paintAlpha = AlphaFor(DescElement());
                    if (_paintAlpha > 0f)
                    {
                        DrawGradientPanel(g, desc);
                        PaintLines(g, plan.DescLines, 0, plan.DescLines.Count,
                            ox + plan.DescContentLeftPx, contentY + plan.DescContentTopPx,
                            plan.LineHeightDescPx, desc);
                    }
                }
                for (int i = 0; i < plan.Subs.Count; i++)
                {
                    var sub = plan.Subs[i];
                    Rectangle rect = Offset(sub.Panel, ox, contentY);
                    if (!g.IsVisible(rect)) continue;
                    _paintAlpha = AlphaFor(SubElement(i));
                    if (_paintAlpha <= 0f) continue;
                    DrawGradientPanel(g, rect);
                    if (sub.Attachments)
                        PaintSubAttachments(g, sub, rect, ox, contentY, plan.LineHeightPx);
                    else
                        PaintLines(g, sub.Lines, 0, sub.Lines.Count, ox + sub.ContentLeftPx,
                            contentY + sub.ContentTopPx, plan.LineHeightPx, rect);
                }
            }
            finally { g.Restore(reading); }
            if (plan.MaxOffsetPx > 0)
            {
                _paintAlpha = AlphaFor(0);
                DrawScrollbar(g, viewport, plan.ContentHeightPx, viewport.Height,
                    _offsetPx, plan.MaxOffsetPx, scale, NativeTooltipLayout.Px(NativeTooltipLayout.ScrollbarWBase, scale));
            }
        }

        private void PaintFloatingMain(Graphics g, NativeTooltipLayout.Plan plan, int ox, int oy)
        {
            var rect = Offset(plan.IntroPanel, ox, oy);
            bool showPanel = !plan.IntroPanel.IsEmpty && g.IsVisible(rect);
            if (showPanel)
            {
                DrawGradientPanel(g, rect);
                if (!plan.IconRect.IsEmpty && g.IsVisible(Offset(plan.IconRect, ox, oy)))
                    DrawIcon(g, Offset(plan.IconRect, ox, oy), plan.IconName);
            }
            if (plan.RailBlocks.Count > 0) PaintRail(g, plan, ox, oy);
            if (!showPanel) return;
            if (!plan.MagazineRow.IsEmpty && g.IsVisible(Offset(plan.MagazineRow, ox, oy)))
                PaintMagazine(g, plan, ox, oy);
            PaintFloatingTitle(g, plan, ox, oy);
            var lines = plan.Plain ? plan.IntroLines : plan.IntroBodyLines;
            PaintLines(g, lines, 0, lines.Count, ox + plan.IntroContentLeftPx,
                oy + plan.IntroContentTopPx, plan.LineHeightIntroPx, rect);
        }

        /// <summary>rich 主框标题：按每行实际宽度居中，保留 run 的 16px 字号与样式。</summary>
        private void PaintFloatingTitle(Graphics g, NativeTooltipLayout.Plan plan,
            int ox, int oy)
        {
            if (plan.IntroTitleLines.Count == 0 || plan.IntroPanel.IsEmpty) return;
            Rectangle clip = Offset(plan.IntroPanel, ox, oy);
            int pad = NativeTooltipLayout.Px(NativeTooltipLayout.PanelPadBase, plan.Scale);
            int contentW = Math.Max(1, plan.IntroPanel.Width - pad * 2);
            float cy = oy + plan.IntroTitleTopPx;
            var visible = g.VisibleClipBounds;
            for (int i = 0; i < plan.IntroTitleLines.Count; i++)
            {
                NativeTooltipLayout.VisualLine line = plan.IntroTitleLines[i];
                float height = line.LineHeightF > 0 ? line.LineHeightF : line.LineHeightPx;
                if (cy >= visible.Bottom) break;
                if (cy + height <= visible.Top) { cy += height; continue; }
                float lineWidth = 0f;
                int markWidth = NativeTooltipLayout.FactionMarkAdvancePx(height);
                foreach (NativeTooltipLayout.VisualLine.Slice slice in line.Slices)
                {
                    lineWidth += slice.WidthF;
                    if (NativeTooltipLayout.HasVisibleFactionMark(slice))
                        lineWidth += markWidth;
                }
                int lineW = (int)Math.Round(lineWidth);
                int x = ox + plan.IntroPanel.X + pad + Math.Max(0, (contentW - lineW) / 2);
                PaintLines(g, plan.IntroTitleLines, i, 1, x, (int)cy,
                    plan.LineHeightIntroPx, clip);
                cy += height;
            }
        }

        /// <summary>
        /// attachments/acquisition 子框：标题 + 名称行 + 缩进附属效果行。
        /// 只绘制落入阅读视口和框体内缘的内容。
        /// </summary>
        private void PaintSubAttachments(Graphics g,
            NativeTooltipLayout.Plan.SubBox sub, Rectangle panelRect,
            int ox, int oy, int lineHeightPx)
        {
            GraphicsState state = g.Save();
            try
            {
                Rectangle clip = panelRect;
                clip.Inflate(-1, -1);
                g.SetClip(clip, CombineMode.Intersect);
                clip = Rectangle.Ceiling(g.VisibleClipBounds);
                if (sub.TitleLines.Count > 0)
                    PaintLines(g, sub.TitleLines, 0, sub.TitleLines.Count,
                        ox + sub.ContentLeftPx, oy + sub.TitleTopPx,
                        lineHeightPx, clip);
                for (int i = 0; i < sub.Rows.Count; i++)
                {
                    var row = sub.Rows[i];
                    if (oy + row.RowTopPx >= clip.Bottom || oy + row.RowBottomPx <= clip.Top) continue;
                    if (!row.IconRect.IsEmpty && g.IsVisible(Offset(row.IconRect, ox, oy)))
                        DrawIcon(g, Offset(row.IconRect, ox, oy), row.IconName, row.IconIsNpc);
                    PaintLines(g, row.Lines, 0, row.Lines.Count,
                        ox + row.TextLeftPx, oy + row.TextTopPx,
                        lineHeightPx, clip);
                    if (row.EffectLines.Count > 0)
                        PaintLines(g, row.EffectLines, 0, row.EffectLines.Count,
                            ox + row.EffectLeftPx, oy + row.EffectTopPx,
                            lineHeightPx, clip);
                }
            }
            finally { g.Restore(state); }
        }

        /// <summary>pinned 检视器：壳（渐变+1px 边+阴影）+ header + 滚动 body。</summary>
        private void PaintPinned(Graphics g, NativeTooltipLayout.Plan plan,
            int ox, int oy, float scale)
        {
            int border = NativeTooltipLayout.Px(NativeTooltipLayout.PinnedBorderBase, scale);
            Rectangle shell = new Rectangle(ox, oy, _placedRect.Width, _placedRect.Height);

            // 阴影近似：Web box-shadow 0 10px 28px → 半透明偏移矩形（高斯模糊无对应物）
            int shOff = NativeTooltipLayout.Px(10, scale);
            int shBlur = NativeTooltipLayout.Px(14, scale);
            using (SolidBrush sh = new SolidBrush(Fade(ShellShadow)))
                g.FillRectangle(sh, shell.X, shell.Y + shOff,
                    shell.Width + shBlur, shell.Height + shOff / 2);

            // 壳：灰族渐变（提高不透明度版）+ 1px 边框
            using (LinearGradientBrush bg = new LinearGradientBrush(
                shell, Fade(ShellGradTop), Fade(ShellGradBot), LinearGradientMode.Vertical))
                g.FillRectangle(bg, shell);
            using (Pen p = new Pen(Fade(ShellBorder), Math.Max(1, border)))
                g.DrawRectangle(p, shell.X, shell.Y, shell.Width - 1, shell.Height - 1);

            // header
            if (!plan.HeaderRect.IsEmpty)
            {
                Rectangle header = Offset(plan.HeaderRect, ox, oy);
                using (SolidBrush b = new SolidBrush(Fade(HeaderBg)))
                    g.FillRectangle(b, header);
                using (Pen sep = new Pen(Fade(HeaderSep), 1f))
                    g.DrawLine(sep, header.Left, header.Bottom - 1,
                        header.Right, header.Bottom - 1);

                int padL = NativeTooltipLayout.Px(
                    NativeTooltipLayout.PinnedHeaderPadLBase, scale);
                int padR = NativeTooltipLayout.Px(
                    NativeTooltipLayout.PinnedHeaderPadRBase, scale);
                int gap = NativeTooltipLayout.Px(
                    NativeTooltipLayout.PinnedHeaderGapBase, scale);

                // close 24×22（含 1px 边 + 6% 白底 + ×）
                Rectangle close = Offset(plan.CloseRect, ox, oy);
                int pressDy = _closePressed ? 1 : 0;
                Rectangle closeDraw = close;
                closeDraw.Offset(0, pressDy);
                using (SolidBrush cb = new SolidBrush(Fade(CloseBg)))
                    g.FillRectangle(cb, closeDraw);
                using (Pen cp = new Pen(Fade(CloseBorder), 1f))
                    g.DrawRectangle(cp, closeDraw.X, closeDraw.Y,
                        closeDraw.Width - 1, closeDraw.Height - 1);
                using (StringFormat csf = new StringFormat(StringFormat.GenericTypographic)
                {
                    Alignment = StringAlignment.Center,
                    LineAlignment = StringAlignment.Center,
                    FormatFlags = StringFormatFlags.NoWrap
                })
                using (SolidBrush ct = new SolidBrush(Fade(TextDefault)))
                    g.DrawString("×", _fontClose, ct, closeDraw, csf);

                // keycap "Esc"（close 左侧）
                int keyPadX = NativeTooltipLayout.Px(
                    NativeTooltipLayout.PinnedKeycapPadXBase, scale);
                int keyPadY = NativeTooltipLayout.Px(
                    NativeTooltipLayout.PinnedKeycapPadYBase, scale);
                Size keyText = TextRenderer.MeasureText("Esc", _fontKeycap,
                    new Size(int.MaxValue, int.MaxValue), TextFormatFlags.NoPadding);
                int keyW = Math.Max(keyText.Width + keyPadX * 2,
                    NativeTooltipLayout.Px(18, scale));
                int keyH = keyText.Height + keyPadY * 2;
                Rectangle keycap = new Rectangle(
                    close.X - gap - keyW,
                    header.Y + (header.Height - keyH) / 2,
                    keyW, keyH);
                using (Pen kp = new Pen(Fade(KeycapBorder), 1f))
                    g.DrawRectangle(kp, keycap.X, keycap.Y, keycap.Width - 1, keycap.Height - 1);
                using (StringFormat ksf = new StringFormat(StringFormat.GenericTypographic)
                {
                    Alignment = StringAlignment.Center,
                    LineAlignment = StringAlignment.Center,
                    FormatFlags = StringFormatFlags.NoWrap
                })
                using (SolidBrush kt = new SolidBrush(Fade(KeycapText)))
                    g.DrawString("Esc", _fontKeycap, kt, keycap, ksf);

                // title（左对齐，省略截断）
                Rectangle titleRect = new Rectangle(
                    header.X + padL, header.Y,
                    Math.Max(0, keycap.X - gap - header.X - padL), header.Height);
                using (SolidBrush tb = new SolidBrush(Fade(TextDefault)))
                using (StringFormat tsf = new StringFormat(StringFormat.GenericTypographic)
                {
                    FormatFlags = StringFormatFlags.NoWrap,
                    Trimming = StringTrimming.EllipsisCharacter,
                    LineAlignment = StringAlignment.Center
                })
                {
                    g.DrawString(plan.Title ?? "", _fontHeaderTitle, tb, titleRect, tsf);
                }
            }

            // body（裁剪 + 行偏移滚动）
            Rectangle body = Offset(plan.BodyRect, ox, oy);
            GraphicsState bodyState = g.Save();
            try
            {
                g.SetClip(body, CombineMode.Intersect);
                int bodyPad = NativeTooltipLayout.Px(
                    NativeTooltipLayout.PinnedBodyPadBase, scale);
                int scrollY = _offsetPx;

                // intro 面板（grid：icon 列 + 文本列）
                Rectangle intro = Offset(plan.PinnedIntroRect, body.X, body.Y - scrollY);
                if (intro.Height > 0 && intro.Bottom > body.Y && intro.Top < body.Bottom)
                {
                    DrawGradientPanel(g, intro);
                    if (!plan.PinnedIconRect.IsEmpty)
                    {
                        Rectangle iconRect = Offset(plan.PinnedIconRect,
                            intro.X, intro.Y);
                        DrawIcon(g, iconRect, plan.IconName);
                    }
                    PaintLines(g, plan.IntroLines, 0, plan.IntroLines.Count,
                        intro.X + plan.PinnedTextX, intro.Y + plan.PinnedTextY,
                        0, intro); // per-line 行高
                }
                // desc 面板（split 时独立全宽）
                if (!plan.PinnedDescRect.IsEmpty)
                {
                    Rectangle desc = Offset(plan.PinnedDescRect, body.X, body.Y - scrollY);
                    DrawGradientPanel(g, desc);
                    int firstDesc = plan.IntroLines.Count;
                    PaintLines(g, plan.DescLines, firstDesc,
                        plan.DescLines.Count - firstDesc,
                        desc.X + bodyPad, desc.Y + bodyPad, 0, desc);
                }
            }
            finally { g.Restore(bodyState); }

            if (plan.DescScrollable)
                DrawScrollbar(g, body, plan.ContentHeightPx, body.Height, _offsetPx, plan.MaxOffsetPx, scale,
                    NativeTooltipLayout.Px(NativeTooltipLayout.PinnedScrollbarWBase, scale));
        }

        /// <summary>浮动/子注释框面板：黑底 80%（204,0,0,0）+ 1px 白描边（2026-10 改版）。
        /// UseHudChrome（Local Player HUD 战利品）保留自己的深色 chrome，不吃新 token。</summary>
        private void DrawGradientPanel(Graphics g, Rectangle rect)
        {
            if (rect.Width <= 0 || rect.Height <= 0) return;
            if (UseHudChrome)
            {
                using (LinearGradientBrush b = new LinearGradientBrush(
                    rect, Fade(Color.FromArgb(248, 34, 38, 39)),
                    Fade(Color.FromArgb(248, 14, 17, 18)), LinearGradientMode.Vertical))
                {
                    b.WrapMode = WrapMode.Tile;
                    g.FillRectangle(b, rect);
                }
                using var edge = new Pen(Fade(Color.FromArgb(158, 166, 167)));
                g.DrawRectangle(edge, rect.X, rect.Y, rect.Width - 1, rect.Height - 1);
                using var inset = new Pen(Fade(Color.FromArgb(65, 73, 74)));
                g.DrawRectangle(inset, rect.X + 2, rect.Y + 2, rect.Width - 5, rect.Height - 5);
                return;
            }
            using (SolidBrush b = new SolidBrush(Fade(PanelBg)))
                g.FillRectangle(b, rect);
            using (Pen p = new Pen(Fade(PanelBorder), 1f))
                g.DrawRectangle(p, rect.X, rect.Y, rect.Width - 1, rect.Height - 1);
        }

        private void PaintLines(Graphics g, List<NativeTooltipLayout.VisualLine> lines,
            int startLine, int maxLines, int x, int y, int lineH, Rectangle? clip)
        {
            if (lines == null || maxLines <= 0) return;
            GraphicsState state = g.Save();
            try
            {
                if (clip.HasValue) g.SetClip(clip.Value, CombineMode.Intersect);
                var visible = g.VisibleClipBounds;
                int count = Math.Min(lines.Count - startLine, maxLines);
                float cy = y;
                float fallback = Math.Max(1, lineH);
                for (int i = 0; i < count; i++)
                {
                    NativeTooltipLayout.VisualLine vl = lines[startLine + i];
                    float rowH = vl.RowHeight(fallback);
                    if (cy >= visible.Bottom) break;
                    if (cy + rowH > visible.Top)
                    {
                        PaintLine(g, vl, x, cy, vl.Height(fallback), visible.Top);
                        if (vl.RightHalf != null)
                            PaintLine(g, vl.RightHalf, x + vl.RightHalfOffsetPx, cy,
                                vl.RightHalf.Height(fallback), visible.Top);
                    }
                    cy += rowH;
                }
            }
            finally { g.Restore(state); }
        }

        private void PaintLine(Graphics g, NativeTooltipLayout.VisualLine vl,
            int x, float cy, float lh, float clipTop)
        {
            if (vl.IsBlank || cy + lh <= clipTop) return;
            if (!vl.IconRect.IsEmpty)
            {
                Rectangle iconRect = vl.IconRect;
                iconRect.X += x;
                iconRect.Y = (int)cy + (int)Math.Round((lh - iconRect.Height) / 2f);
                DrawIcon(g, iconRect, vl.IconName);
            }
            float cx = x + vl.TextOffsetPx;
            for (int s = 0; s < vl.Slices.Count; s++)
            {
                NativeTooltipLayout.VisualLine.Slice slice = vl.Slices[s];
                if (string.IsNullOrEmpty(slice.Text)) continue;
                bool aLegion = NativeTooltipLayout.IsALegionSlice(slice);
                bool warlord = NativeTooltipLayout.IsWarlordSlice(slice);
                bool noah = NativeTooltipLayout.IsNoahSlice(slice);
                int markSize = Math.Max(1, (int)Math.Round(lh));
                if (aLegion && slice.ShowFactionMark)
                {
                    DrawIcon(g, new Rectangle((int)cx, (int)cy,
                        markSize, markSize), null, false, true);
                    cx += markSize + 2;
                }
                if (warlord && slice.ShowFactionMark)
                {
                    DrawIcon(g, new Rectangle((int)cx, (int)cy,
                        markSize, markSize), null, false, false, true);
                    cx += markSize + 2;
                }
                if (noah && slice.ShowFactionMark)
                {
                    DrawIcon(g, new Rectangle((int)cx, (int)cy,
                        markSize, markSize), null, false, false, false, true);
                    cx += markSize + 2;
                }
                Color color = noah ? Color.FromArgb(126, 182, 255)
                    : warlord ? Color.FromArgb(255, 255, 224)
                    : aLegion ? Color.FromArgb(255, 0, 0)
                    : IsLegacyDarkRedSlice(slice) ? TextDefault
                    : slice.Color.HasValue ? slice.Color.Value : TextDefault;
                if (!aLegion && !warlord && slice.Color.HasValue
                    && slice.Color.Value.R == 0 && slice.Color.Value.G == 0 && slice.Color.Value.B == 0)
                {
                    using (SolidBrush backdrop = new SolidBrush(Fade(Color.White)))
                    {
                        g.FillRectangle(backdrop, cx - 1, cy, slice.WidthF + 2, lh);
                    }
                }
                NativeTooltipLayout.RunFont font = slice.FontOf();
                if (aLegion || warlord || noah) font.Underline = true;
                using (SolidBrush brush = new SolidBrush(Fade(color)))
                {
                    g.DrawString(slice.PaintOverride ?? slice.Text, FontFor(font),
                        brush, new PointF(cx, cy), _textFormat);
                }
                cx += slice.WidthF;
            }
        }

        private static bool IsLegacyDarkRedSlice(NativeTooltipLayout.VisualLine.Slice slice)
        {
            return slice.Color.HasValue && slice.Color.Value.R == 178
                && slice.Color.Value.G == 34 && slice.Color.Value.B == 34;
        }

        /// <summary>
        /// 图标：普通 alpha 绘制（2026-10 改版：Web --tt-icon-blend 同步改
        /// normal——黑底上 overlay 混合恒得黑，图标会没形）。
        /// 缩放结果按 icon+尺寸 字典缓存（主/弹夹/插件图标同帧共存，不互相逐出）。
        /// </summary>
        private void DrawIcon(Graphics g, Rectangle rect, string iconName,
            bool npcPortrait = false, bool aLegionMark = false, bool warlordMark = false, bool noahMark = false)
        {
            Bitmap frame = null;
            if (_icons != null && (aLegionMark || warlordMark || noahMark || !string.IsNullOrEmpty(iconName)))
            {
                LootIconCatalog.LootIconFrames frames;
                bool found = noahMark ? _icons.TryGetNoahMark(out frames)
                    : warlordMark ? _icons.TryGetWarlordMark(out frames)
                    : aLegionMark ? _icons.TryGetALegionMark(out frames)
                    : npcPortrait ? _icons.TryGetNpc(iconName, out frames)
                    : _icons.TryGet(iconName, out frames);
                if (found && frames != null) frame = frames.First;
            }
            if (frame == null)
            {
                // manifest 未命中 / catalog 缺席 → .flash-tt-icon-placeholder：
                // rgba(255,255,255,.03) 底 + 1px 虚线 divider 色框
                using (SolidBrush b = new SolidBrush(Fade(IconPlaceholderBg)))
                    g.FillRectangle(b, rect);
                using (Pen p = new Pen(Fade(Divider), 1f))
                {
                    p.DashStyle = DashStyle.Dash;
                    g.DrawRectangle(p, rect.X, rect.Y, rect.Width - 1, rect.Height - 1);
                }
                return;
            }

            // intro/pinned 大图标从原始素材按目标尺寸重采样，避免 64px 播放缩略图放大发糊。
            if (rect.Width >= DetailIconMinPx)
            {
                Bitmap detail = noahMark ? _icons.TryGetNoahDetail(rect.Width)
                    : warlordMark ? _icons.TryGetWarlordDetail(rect.Width)
                    : aLegionMark ? _icons.TryGetALegionDetail(rect.Width)
                    : npcPortrait ? _icons.TryGetNpcDetail(iconName, rect.Width)
                    : _icons.TryGetDetail(iconName, rect.Width);
                if (detail != null)
                {
                    DrawBitmapWithAlpha(g, detail, rect);
                    return;
                }
            }

            string key = (noahMark ? "noah:" : warlordMark ? "warlord:" : aLegionMark ? "a-legion:"
                : npcPortrait ? "npc:" : "item:") + iconName
                + "|" + rect.Width + "x" + rect.Height;
            Bitmap scaled;
            if (!_iconScaled.TryGetValue(key, out scaled) || scaled == null)
            {
                int w = Math.Max(1, rect.Width), h = Math.Max(1, rect.Height);
                Bitmap output = new Bitmap(w, h, PixelFormat.Format32bppArgb);
                using (Graphics sg = Graphics.FromImage(output))
                {
                    sg.InterpolationMode = InterpolationMode.HighQualityBicubic;
                    sg.DrawImage(frame, 0, 0, w, h);
                }
                scaled = output;
                _iconScaled[key] = output;
                _iconScaledOrder.Add(key);
                if (_iconScaledOrder.Count > IconScaledCap)
                {
                    string oldest = _iconScaledOrder[0];
                    _iconScaledOrder.RemoveAt(0);
                    Bitmap victim;
                    if (_iconScaled.TryGetValue(oldest, out victim))
                    {
                        _iconScaled.Remove(oldest);
                        if (victim != null) victim.Dispose();
                    }
                }
            }
            DrawBitmapWithAlpha(g, scaled, rect);
        }

        private void DrawBitmapWithAlpha(Graphics g, Bitmap bitmap, Rectangle rect)
        {
            if (_paintAlpha >= 0.999f)
            {
                g.DrawImageUnscaled(bitmap, rect.X, rect.Y);
                return;
            }
            // 淡入淡出期间用 ColorMatrix 缩 alpha（缓存的位图保持原样不重算）
            float a = _paintAlpha <= 0f ? 0f : _paintAlpha;
            using (ImageAttributes attr = new ImageAttributes())
            {
                ColorMatrix m = new ColorMatrix();
                m.Matrix33 = a;
                attr.SetColorMatrix(m, ColorMatrixFlag.Default, ColorAdjustType.Bitmap);
                g.DrawImage(bitmap,
                    new Rectangle(rect.X, rect.Y, bitmap.Width, bitmap.Height),
                    0, 0, bitmap.Width, bitmap.Height, GraphicsUnit.Pixel, attr);
            }
        }

        /// <summary>
        /// dense 检视状态条（.panel-tooltip-inspection-status 复刻）：
        /// 底 = 90deg 渐变 accent 17/19%（over --tt-status-bg）→ 4/5% → transparent；
        /// 左边条 2px accent；底边 1px text 14%；圆点 6px；文案 11px/600 白 88%；
        /// pending 附 72×2 进度槽（web 为 scaleX 0→1 动画，native 按
        /// 1 - remaining/1000ms 直接取当前进度）。
        /// inspect = 折叠稳态：只画渐变底 + 左边条（圆点/文案已淡出、meter display:none）。
        /// </summary>
        private void PaintInspectionStrip(Graphics g, Rectangle strip,
            string state, float scale)
        {
            if (strip.Width <= 0 || strip.Height <= 0) return;
            bool pending = state == NativeTooltipLayout.InspStatePending;
            Color accent = pending ? InspPending : InspAccept;

            Color c0 = Fade(MixOver(accent, InspStatusBg, pending ? 0.17 : 0.19));
            Color c1 = MixOver(accent, InspStatusBg, pending ? 0.04 : 0.05);
            using (LinearGradientBrush bg = new LinearGradientBrush(
                strip, c0, Color.FromArgb(0, c1), LinearGradientMode.Horizontal))
            {
                ColorBlend blend = new ColorBlend(3);
                blend.Positions = new float[] { 0f, 0.72f, 1f };
                blend.Colors = new Color[] { c0, Fade(c1), Color.FromArgb(0, c1) };
                bg.InterpolationColors = blend;
                g.FillRectangle(bg, strip);
            }
            // 左边条：pending accent 82% / inspect accent 88%
            int border = NativeTooltipLayout.Px(NativeTooltipLayout.InspBorderLBase, scale);
            using (SolidBrush eb = new SolidBrush(Fade(Color.FromArgb(
                pending ? 209 : 225, accent))))
                g.FillRectangle(eb, strip.X, strip.Y, border, strip.Height);
            if (!pending) return;

            // 底边 1px text 14%
            using (SolidBrush bb = new SolidBrush(Fade(Color.FromArgb(36, 255, 255, 255))))
                g.FillRectangle(bb, strip.X, strip.Bottom - 1, strip.Width, 1);

            int padX = NativeTooltipLayout.Px(NativeTooltipLayout.InspPadXBase, scale);
            int gap = NativeTooltipLayout.Px(NativeTooltipLayout.InspGapBase, scale);
            int meterW = NativeTooltipLayout.Px(NativeTooltipLayout.InspMeterWBase, scale);
            int meterX = strip.Right - padX - meterW;

            // 圆点 6px accent 86%（CSS box-shadow 辉光无 GDI 对应物，略）
            int dot = NativeTooltipLayout.Px(NativeTooltipLayout.InspDotBase, scale);
            int dotX = strip.X + border + padX;
            using (SolidBrush db = new SolidBrush(Fade(Color.FromArgb(219, InspPending))))
                g.FillEllipse(db, dotX, strip.Y + (strip.Height - dot) / 2, dot, dot);

            // 文案 11px w600 白 88%（_fontHeaderTitle = 11px Bold）
            int labelX = dotX + dot + gap;
            using (SolidBrush tb = new SolidBrush(Fade(Color.FromArgb(224, 255, 255, 255))))
            using (StringFormat sf = new StringFormat(StringFormat.GenericTypographic)
            {
                FormatFlags = StringFormatFlags.NoWrap | StringFormatFlags.NoClip,
                LineAlignment = StringAlignment.Center
            })
            {
                g.DrawString(NativeTooltipLayout.InspPendingLabel, _fontHeaderTitle, tb,
                    new Rectangle(labelX, strip.Y,
                        Math.Max(0, meterX - gap - labelX), strip.Height), sf);
            }

            // 进度槽 72×2 accent 82%：web 动画 scaleX 0→1 over remainingMs
            // （--wb-motion-busy = 1000ms = 默认检视停顿时长）
            int mh = NativeTooltipLayout.Px(NativeTooltipLayout.InspMeterHBase, scale);
            double frac = 1.0 - Math.Min(1.0,
                _inspectionRemainingMs / (double)InspDelayMs);
            using (SolidBrush mb = new SolidBrush(Color.FromArgb(209, InspPending)))
                g.FillRectangle(mb, meterX,
                    strip.Y + (strip.Height - mh) / 2,
                    Math.Max(0, (int)Math.Round(meterW * frac)), mh);
        }

        /// <summary>color-mix(in srgb, accent p%, base) 展开（base 不透明 → 结果不透明）。</summary>
        private static Color MixOver(Color accent, Color baseColor, double p)
        {
            return Color.FromArgb(255,
                (int)(accent.R * p + baseColor.R * (1 - p) + 0.5),
                (int)(accent.G * p + baseColor.G * (1 - p) + 0.5),
                (int)(accent.B * p + baseColor.B * (1 - p) + 0.5));
        }

        /// <summary>
        /// ownerRect 缺失时的滚轮边界：Flash 客户区屏幕矩形（root 约定缺省至少
        /// 限定客户区，不全屏吞轮）。无 handle 时退化为布局同域的 client 原点矩形。
        /// </summary>
        private Rectangle AnchorScreenClientRect()
        {
            if (_anchor.IsHandleCreated)
            {
                try
                {
                    return new Rectangle(_anchor.PointToScreen(Point.Empty),
                        _anchor.ClientSize);
                }
                catch { }
            }
            return new Rectangle(Point.Empty, _anchor.ClientSize);
        }

        /// <summary>
        /// ::-webkit-scrollbar 复刻：轨道 = 面板右缘整高 6px 半透明深色；
        /// 滑块 min-height 28px、1px 描边、radius 1px。
        /// </summary>
        private void DrawScrollbar(Graphics g, Rectangle panelRect,
            int totalLines, int visibleLines, int scrollLine, int maxScrollLine, float scale, int sbW)
        {
            if (maxScrollLine <= 0 || panelRect.Height < 8) return;
            int w = Math.Max(2, sbW);
            int trackX = panelRect.Right - w;
            using (SolidBrush track = new SolidBrush(Fade(ScrollTrack)))
                g.FillRectangle(track, trackX, panelRect.Top, w, panelRect.Height);
            int thumbMin = NativeTooltipLayout.Px(
                NativeTooltipLayout.ScrollThumbMinHBase, scale);
            int thumbH = Math.Min(panelRect.Height, Math.Max(thumbMin,
                (int)Math.Round(panelRect.Height * (double)visibleLines / Math.Max(1, totalLines))));
            int travel = Math.Max(0, panelRect.Height - thumbH);
            // 部分可见行/变行高使 MaxStartLine 不等于 total-visible。
            // 使用真实滚动上限，否则滚到底时滑块会画到面板外。
            int thumbY = panelRect.Top + (int)Math.Round(travel * (double)scrollLine
                / maxScrollLine);
            using (SolidBrush thumb = new SolidBrush(Fade(ScrollThumb)))
                g.FillRectangle(thumb, trackX, thumbY, w, thumbH);
            using (Pen border = new Pen(Fade(ScrollThumbBorder), 1f))
                g.DrawRectangle(border, trackX, thumbY, w - 1, thumbH - 1);
        }

        private static Rectangle Offset(Rectangle r, int dx, int dy)
        {
            return new Rectangle(r.X + dx, r.Y + dy, r.Width, r.Height);
        }

        /// <summary>
        /// 书签插条：白底块自上而下排开（stacked 时横排在面板上方），块宽随字数。
        /// 块缘与块内文字都朝图片一侧对齐：图片左侧时靠右，镜像到图片右侧时靠左；
        /// 朝图片的一侧留 PadX 内边距。黑字 85% 不透明度。形状与块宽由布局层按
        /// 实际文字测量算好（RailBlocks），这里只做填充与排版。
        /// </summary>
        private void PaintRail(Graphics g, NativeTooltipLayout.Plan plan,
            int ox, int oy)
        {
            int position = 0;
            foreach (NativeTooltipLayout.Plan.RailBlock block in plan.RailBlocks)
            {
                Rectangle r = Offset(block.Rect, ox, oy);
                Color fill = ++position == 3 ? MotionRailFill : RailFill;
                using (SolidBrush b = new SolidBrush(Fade(fill)))
                    g.FillRectangle(b, r);
                if (string.IsNullOrEmpty(block.Text)) continue;

                Font font = CachedFont(RailFontRole, block.FontPx, FontStyle.Bold);
                if (font == null) continue;
                // overflow:hidden 等价：块宽有上限，超长文字裁在块内而不是压到面板上
                GraphicsState state = g.Save();
                try
                {
                    Rectangle textClip = r;
                    textClip.Inflate(-1, -1);
                    g.SetClip(textClip, CombineMode.Intersect);
                    Rectangle textRect = r;
                    if (plan.Mirrored) textRect.X += block.PadX;
                    textRect.Width = Math.Max(1, textRect.Width - block.PadX);
                    using (SolidBrush tb = new SolidBrush(Fade(RailText)))
                    using (StringFormat sf = new StringFormat(StringFormat.GenericTypographic)
                    {
                        Alignment = plan.Mirrored ? StringAlignment.Near : StringAlignment.Far,
                        LineAlignment = StringAlignment.Center,
                        FormatFlags = StringFormatFlags.NoWrap | StringFormatFlags.NoClip
                    })
                        g.DrawString(block.Text, font, tb, textRect, sf);
                }
                finally { g.Restore(state); }
            }
        }

        /// <summary>
        /// 弹夹独立行：白线把"使用弹夹"正文与弹夹框分隔。第一行 = 弹夹图标
        /// （正方形，边长 MagIconBase，与弹夹名垂直居中）+ 弹夹名；
        /// 第二行 = 子弹类型（与弹夹名同左缘）。图标只是绘制，不注册命中区，
        /// 因此不会再触发一层注释框（避免嵌套）。
        /// </summary>
        private void PaintMagazine(Graphics g, NativeTooltipLayout.Plan plan,
            int ox, int oy)
        {
            Rectangle row = Offset(plan.MagazineRow, ox, oy);
            if (row.Width <= 0 || row.Height <= 0) return;

            if (plan.MagazineDividerY > 0 && !plan.IntroPanel.IsEmpty)
            {
                Rectangle panel = Offset(plan.IntroPanel, ox, oy);
                int y = oy + plan.MagazineDividerY;
                int pad = Math.Max(1, NativeTooltipLayout.Px(
                    NativeTooltipLayout.PanelPadBase, CurrentScaleForLayout()));
                using (Pen p = new Pen(Fade(PanelBorder), 1f))
                    g.DrawLine(p, panel.X + pad, y, panel.Right - pad - 1, y);
            }

            if (!plan.MagazineIconRect.IsEmpty)
                DrawIcon(g, Offset(plan.MagazineIconRect, ox, oy),
                    plan.MagazineIconName);

            Font font = CachedFont(TooltipFontRole, plan.MagazineFontPx, FontStyle.Regular);
            if (font == null) return;

            if (!string.IsNullOrEmpty(plan.MagazineName) && plan.MagazineNameH > 0)
                PaintSingleLine(g, plan.MagazineName, font, Fade(TextDefault),
                    ox + plan.MagazineTextLeftPx, oy + plan.MagazineNameTopPx,
                    Math.Max(1, ox + row.Right - (ox + plan.MagazineTextLeftPx)),
                    plan.MagazineNameH);

            if (!string.IsNullOrEmpty(plan.MagazineAmmo) && plan.MagazineAmmoH > 0)
                PaintSingleLine(g, plan.MagazineAmmo, font,
                    Fade(Color.FromArgb(204, 255, 255, 255)),
                    ox + plan.MagazineTextLeftPx, oy + plan.MagazineAmmoTopPx,
                    Math.Max(1, ox + row.Right - (ox + plan.MagazineTextLeftPx)),
                    plan.MagazineAmmoH);
        }

        /// <summary>单行文本（垂直居中、不换行不裁剪），弹夹名/子弹类型共用。</summary>
        private static void PaintSingleLine(Graphics g, string text, Font font,
            Color color, int x, int y, int w, int h)
        {
            Rectangle box = new Rectangle(x, y, Math.Max(1, w), Math.Max(1, h));
            using (SolidBrush b = new SolidBrush(color))
            using (StringFormat sf = new StringFormat(StringFormat.GenericTypographic)
            {
                FormatFlags = StringFormatFlags.NoWrap | StringFormatFlags.NoClip,
                LineAlignment = StringAlignment.Center
            })
                g.DrawString(text, font, b, box, sf);
        }

        /// <summary>行高/内边距等 CSS px token 落到物理 px 时用的缩放（与布局同源）。</summary>
        private float CurrentScaleForLayout()
        {
            return _lastLayoutScale > 0f ? _lastLayoutScale : CurrentScale();
        }

        /// <summary>当前绘制组透明度落到颜色的 A 通道；静止态原样返回。</summary>
        private Color Fade(Color color)
        {
            return ScaleAlpha(color, _paintAlpha);
        }

        /// <summary>role+物理 px+style 缓存字体（与 run 级样式字体共用 _styledFonts）。</summary>
        private Font CachedFont(string role, float sizePx, FontStyle style)
        {
            if (sizePx <= 0f) return null;
            string key = role + "|"
                + ((int)Math.Round(sizePx)).ToString(
                    System.Globalization.CultureInfo.InvariantCulture)
                + "|" + (int)style;
            Font font;
            if (_styledFonts.TryGetValue(key, out font)) return font;
            font = NativeHudFonts.CreateRoleFont(role, sizePx, style,
                GraphicsUnit.Pixel);
            _styledFonts[key] = font;
            return font;
        }

        #endregion

        #region 内部实现

        private bool CloseHit(Point local)
        {
            return !_plan.CloseRect.IsEmpty && _plan.CloseRect.Contains(local);
        }

        private void Clear()
        {
            CancelPointerMove();
            _livePointer = null;
            _doc = null;
            _plan = null;
            _offsetPx = 0;
            _closePressed = false;
            _lockedSide = null;
            _anchorValid = false;
            _ownerBounds = null;
            _inspectionState = "idle";
            _inspectionRemainingMs = 0;
            _fadePhase = 0;
            _fadeElapsedMs = 0;
            _fadeElements = 0;
            _fadeFrom = null;
            _paintAlpha = 1f;
            RaiseAnimationState();
            FireBounds();
            FireRepaint();
        }

        // ── 淡入淡出 ──
        //
        // 元素编号（对齐 Web fadeMsForSub 的侧栏序）：
        //   0     = 主框（intro 面板 / icon / 插条 / 弹夹行 / 检视条）
        //   1     = 描述栏（split 时是侧栏第 1 框，675ms）
        //   1..n  = 子注释框；有 desc 时整体顺延为 2..n+1（750/825…）
        // 淡入：主框 FadeInMs；第 i 个侧栏框 = FadeInMs×(SubRevealFactor + i×SubRevealStep)，
        //       越靠下的框越晚到位。
        // 淡出：进入时快照每个元素的当前透明度，共用同一个 FadeOutMs 窗口线性归零——
        //       alpha_i(t) = from_i × (1 − t/FadeOutMs)。因为所有元素同刻开始、同跨度
        //       线性衰减，无论被打断在淡入的哪一段，都必然与主框同时消失（用户硬要求）。

        /// <summary>描述栏的淡入元素号；无 split desc 时返回 0（与主框同组）。</summary>
        private int DescElement()
        {
            return _plan != null && _plan.Split && !_plan.DescPanel.IsEmpty ? 1 : 0;
        }

        /// <summary>第 i 个子注释框的淡入元素号（有 desc 时 desc 占 1，子框从 2 起）。</summary>
        private int SubElement(int index)
        {
            return DescElement() + 1 + index;
        }

        private int FadeElementCount()
        {
            if (_plan == null) return 1;
            return 1 + (DescElement() > 0 ? 1 : 0)
                + (_plan.Subs != null ? _plan.Subs.Count : 0);
        }

        private void BeginReveal()
        {
            _fadeElements = FadeElementCount();
            _fadePhase = 1;
            _fadeElapsedMs = 0;
            _fadeFrom = null;
            RaiseAnimationState();
        }

        private void BeginFadeOut()
        {
            CancelPointerMove();
            // 会话已结束：检视投影态即刻归零（控制器不再拥有这个框），
            // 已排好的状态条留在 plan 里随框一起淡出。
            _inspectionState = "idle";
            _inspectionRemainingMs = 0;
            int n = Math.Max(1, _fadeElements);
            float[] from = new float[n];
            for (int i = 0; i < n; i++) from[i] = AlphaFor(i);
            _fadeFrom = from;
            _fadePhase = 2;
            _fadeElapsedMs = 0;
            RaiseAnimationState();
            FireRepaint();
        }

        /// <summary>元素淡入总时长（物理 ms）。0=主框，1..n=子框。</summary>
        private static int RevealMs(int element)
        {
            if (element <= 0) return FadeInMs;
            return (int)Math.Round(FadeInMs
                * (double)(SubRevealFactor + SubRevealStep * (element - 1)));
        }

        /// <summary>匹配 CSS transition-timing-function: ease-out = cubic-bezier(0, 0, 0.58, 1)。</summary>
        internal static float EaseOut(float t)
        {
            if (t <= 0f) return 0f;
            if (t >= 1f) return 1f;
            double lo = 0.0;
            double hi = 1.0;
            double s = Math.Min(1.0, Math.Sqrt(t / 1.74));
            for (int i = 0; i < 8; i++)
            {
                double x = s * s * (1.74 - 0.74 * s);
                double err = x - t;
                if (Math.Abs(err) < 1e-6) break;
                if (err < 0.0) lo = s; else hi = s;
                double dx = s * (3.48 - 2.22 * s);
                double next = dx > 1e-6 ? s - err / dx : 0.5 * (lo + hi);
                s = (next > lo && next < hi) ? next : 0.5 * (lo + hi);
            }
            return (float)(s * s * (3.0 - 2.0 * s));
        }

        /// <summary>元素当前透明度（0..1）。静止态恒 1；淡入走 ease-out，淡出走 linear。</summary>
        private float AlphaFor(int element)
        {
            if (_fadePhase == 0) return 1f;
            if (_fadePhase == 2)
            {
                float from = 1f;
                if (_fadeFrom != null && _fadeFrom.Length > 0)
                    from = element < _fadeFrom.Length
                        ? _fadeFrom[element]
                        : _fadeFrom[_fadeFrom.Length - 1];
                float k = 1f - (float)_fadeElapsedMs / FadeOutMs;
                return k <= 0f ? 0f : from * k;
            }
            float a = (float)_fadeElapsedMs / RevealMs(element);
            return a <= 0f ? 0f : (a >= 1f ? 1f : EaseOut(a));
        }

        /// <summary>重排后子框数可能变化：淡出快照同步补齐，越界索引沿用末个子框的
        /// 当前透明度（不会让新出现的子框在淡出中途跳成不透明）。</summary>
        private void SyncFadeElements()
        {
            int n = FadeElementCount();
            if (n == _fadeElements) return;
            if (_fadePhase == 2 && _fadeFrom != null)
            {
                float[] next = new float[n];
                for (int i = 0; i < n; i++) next[i] = AlphaFor(i);
                _fadeFrom = next;
            }
            _fadeElements = n;
        }

        private int LastRevealMs()
        {
            return RevealMs(Math.Max(0, _fadeElements - 1));
        }

        private void RaiseAnimationState()
        {
            EventHandler handler = AnimationStateChanged;
            if (handler != null) handler(this, EventArgs.Empty);
        }

        /// <summary>把 alpha 乘到颜色的 A 通道（0 时保留 0，绘制原语自行跳过）。</summary>
        private static Color ScaleAlpha(Color color, float alpha)
        {
            if (alpha >= 0.999f) return color;
            if (alpha <= 0f) return Color.FromArgb(0, color.R, color.G, color.B);
            return Color.FromArgb(
                (int)Math.Round(color.A * (double)alpha), color.R, color.G, color.B);
        }

        /// <summary>
        /// 宿主窗口 DPI 缩放（物理 px / 视口 CSS px）：默认 anchor.DeviceDpi/96f
        /// （owner 窗口 per-monitor DPI，非全局 system DPI）；provider 注入值、
        /// 无 handle / 异常 / 非正值一律兜底 1f。
        /// </summary>
        private float CurrentDpiScale()
        {
            float dpi;
            try
            {
                dpi = _dpiScaleProvider != null
                    ? _dpiScaleProvider() : _anchor.DeviceDpi / 96f;
            }
            catch { dpi = 1f; }
            if (float.IsNaN(dpi) || float.IsInfinity(dpi) || dpi <= 0f) dpi = 1f;
            return dpi;
        }

        /// <summary>
        /// Web 缩放（物理 px / tooltip 本地 CSS px）：
        /// --cf7-overlay-scale 在 CSS px 域 clamp 为 max(0.25, innerHeight/864)，
        /// 再经 DPI 落到物理 = max(0.25×dpi, clientH/864)。viewport 用宿主整个
        /// client 矩形（=innerWidth/innerHeight×dpi），不是 Flash letterbox。
        /// </summary>
        private float CurrentScale()
        {
            int h = _anchor.ClientSize.Height;
            if (h <= 0) return 1f;
            float baseline = Math.Max(WebMinScale * CurrentDpiScale(), h / WebDesignHeight);
            if (_visualScaleProvider == null) return baseline;
            float custom;
            try { custom = _visualScaleProvider(); }
            catch { return baseline; }
            return float.IsNaN(custom) || float.IsInfinity(custom) || custom <= 0f
                ? baseline : Math.Max(WebMinScale * CurrentDpiScale(), custom);
        }

        private void EnsureFonts(float scale)
        {
            if (Math.Abs(scale - _lastFontScale) < 0.01f
                && _fontBody != null && _fontBold != null) return;
            _lastFontScale = scale;
            DisposeFonts();
            _fontBody = NativeHudFonts.CreateRoleFont(TooltipFontRole,
                BodyFontBase * scale, FontStyle.Regular, GraphicsUnit.Pixel);
            _fontBold = NativeHudFonts.CreateRoleFont(TooltipFontRole,
                BodyFontBase * scale, FontStyle.Bold, GraphicsUnit.Pixel);
            _fontHeaderTitle = NativeHudFonts.CreateRoleFont(TooltipFontRole,
                PinnedTitleFontBase * scale, FontStyle.Bold, GraphicsUnit.Pixel);
            _fontKeycap = NativeHudFonts.CreateRoleFont(TooltipFontRole,
                PinnedKeycapFontBase * scale, FontStyle.Regular, GraphicsUnit.Pixel);
            _fontClose = NativeHudFonts.CreateRoleFont(TooltipFontRole,
                PinnedCloseFontBase * scale, FontStyle.Regular, GraphicsUnit.Pixel);
        }

        private void DisposeFonts()
        {
            if (_fontBody != null) { _fontBody.Dispose(); _fontBody = null; }
            if (_fontBold != null) { _fontBold.Dispose(); _fontBold = null; }
            if (_fontHeaderTitle != null) { _fontHeaderTitle.Dispose(); _fontHeaderTitle = null; }
            if (_fontKeycap != null) { _fontKeycap.Dispose(); _fontKeycap = null; }
            if (_fontClose != null) { _fontClose.Dispose(); _fontClose = null; }
            foreach (Font f in _styledFonts.Values) f.Dispose();
            _styledFonts.Clear();
        }

        /// <summary>与绘制完全同源的测量：Graphics.MeasureString + 同一 _textFormat。</summary>
        private Graphics MeasureGraphics
        {
            get
            {
                if (_measureG == null)
                {
                    _measureBmp = new Bitmap(1, 1);
                    _measureG = Graphics.FromImage(_measureBmp);
                    _measureG.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
                }
                return _measureG;
            }
        }

        /// <summary>
        /// run.fontFace（sanitizer 别名）→ 字体目录 roleId。
        /// 有效基线对齐（root-font-probe 2026-09-12 Edge DOM 实证）：legacy Web
        /// 的 FONT FACE 产出畸形引号 style——font-family:"MS Mincho", serif
        /// 被 HTML 解析成属性碎片，MS Mincho/Fixedsys 实际被忽略，computed
        /// family 仍是 Microsoft YaHei；web document 适配器同样有效回退。
        /// 故 legacy 别名当前一律渲染为 TooltipFontRole——FontFace 语义字段
        /// 仍保留在 run/slice 上供 parity 核对，不向 GDI+ 传无效字体名；
        /// catalog 的 legacy.tooltip.* 角色留待真正接入原生字体时再启用。
        /// </summary>
        private static string MapFontFace(string face)
        {
            if (face == null) return null;
            switch (face.Trim().ToLowerInvariant())
            {
                case "ms mincho":
                case "fixedsys":
                    return TooltipFontRole;
                default:
                    return null;
            }
        }

        /// <summary>slice 字体：缺省样式走 _fontBody/_fontBold；带 run 样式字段时按
        /// role+字号（CSS px×scale）+FontStyle 建缓存字体。FontFace 当前不改变
        /// 渲染字体（有效基线=正文体，见 MapFontFace），不计 styled。</summary>
        private Font FontFor(NativeTooltipLayout.RunFont f)
        {
            bool styled = f.Italic || f.Underline || f.FontSize.HasValue;
            if (!styled) return f.Bold ? _fontBold : _fontBody;
            string role = MapFontFace(f.FontFace) ?? TooltipFontRole;
            float size = (f.FontSize.HasValue ? f.FontSize.Value : BodyFontBase)
                * CurrentScale();
            FontStyle style = FontStyle.Regular;
            if (f.Bold) style |= FontStyle.Bold;
            if (f.Italic) style |= FontStyle.Italic;
            if (f.Underline) style |= FontStyle.Underline;
            string key = role + "|" + size.ToString("0.###",
                System.Globalization.CultureInfo.InvariantCulture) + "|" + (int)style;
            Font cached;
            if (_styledFonts.TryGetValue(key, out cached)) return cached;
            Font font = NativeHudFonts.CreateRoleFont(role, size, style,
                GraphicsUnit.Pixel);
            _styledFonts[key] = font;
            return font;
        }

        private Func<string, NativeTooltipLayout.RunFont, int> CreateLayoutMeasure()
        {
            // One computation can visit the same prefix several times. The Plan
            // keeps only final widths, so no measured strings outlive this call.
            var widths = new Dictionary<(string, bool, bool, bool, int?, string), int>();
            return (text, style) =>
            {
                var key = (text, style.Bold, style.Italic, style.Underline,
                    style.FontSize, style.FontFace);
                if (!widths.TryGetValue(key, out int width))
                {
                    width = (int)Math.Ceiling(MeasureGraphics.MeasureString(text,
                        FontFor(style), PointF.Empty, _textFormat).Width);
                    if (text.Length <= 256 && widths.Count < 2048) widths.Add(key, width);
                }
                return width;
            };
        }

        private void InvalidateLayout()
        {
            _lastLayoutScale = -1f;
            if (Visible)
            {
                EnsureLayout(false);
                FireBounds();
                FireRepaint();
            }
        }

        /// <summary>确保 _plan/_placedRect 与当前 doc、缩放、视口、DPI 一致。</summary>
        private void EnsureLayout(bool force)
        {
            if (_doc == null) { _plan = null; return; }
            float dpi = CurrentDpiScale();
            float scale = CurrentScale();
            // viewport = 宿主窗口 client 矩形物理 px（=Web innerWidth/innerHeight
            // ×dpi），不是 Flash letterbox——与 positionFloating 的 vw/vh 对齐。
            int vpWi = Math.Max(1, _anchor.ClientSize.Width);
            int vpHi = Math.Max(1, _anchor.ClientSize.Height);

            // 无 handle 时 PointToScreen 会把控件挂到 WinForms parking window，
            // 返回任意原点——此时布局退化为 anchor 客户区坐标域（原点 0,0），
            // 与 hudOrigin=Empty 的绘制画布保持一致（fixture/早期 show 路径）。
            bool mapped = _anchor.IsHandleCreated;
            Point vpOrigin = Point.Empty;
            if (mapped)
            {
                try { vpOrigin = _anchor.PointToScreen(Point.Empty); } catch { mapped = false; }
            }
            Rectangle viewport = new Rectangle(vpOrigin.X, vpOrigin.Y, vpWi, vpHi);

            bool anchorChanged = false;
            bool readingChanged = false;
            if (_livePointer.HasValue)
            {
                Point pointer = _livePointer.Value;
                anchorChanged = !_anchorValid || _anchorScreen != pointer;
                _anchorScreen = pointer;
                _anchorValid = true;
            }
            else if (_doc.HasAnchor)
            {
                int sx, sy;
                if (mapped)
                {
                    _mapper.FlashToScreen(_doc.AnchorX, _doc.AnchorY, out sx, out sy);
                }
                else
                {
                    // 无 handle：Flash 舞台坐标按比例落到 client 域（letterbox 含内）
                    float vpX, vpY, vpW, vpH;
                    _mapper.CalcViewport(out vpX, out vpY, out vpW, out vpH);
                    sx = (int)(vpX + _doc.AnchorX / StageW * vpW);
                    sy = (int)(vpY + _doc.AnchorY / StageH * vpH);
                }
                if (!_anchorValid || _anchorScreen.X != sx || _anchorScreen.Y != sy)
                {
                    _anchorScreen = new Point(sx, sy);
                    _anchorValid = true;
                    anchorChanged = true;
                }
            }
            else if (!_anchorValid)
            {
                // 无锚点：视口中心
                _anchorScreen = new Point(viewport.X + viewport.Width / 2, viewport.Y + viewport.Height / 2);
                _anchorValid = true;
                anchorChanged = true;
            }

            Rectangle placementAnchor = new Rectangle(_anchorScreen, Size.Empty);
            if (_doc.AnchorRect.HasValue)
            {
                RectangleF logical = _doc.AnchorRect.Value;
                int left, top, right, bottom;
                if (mapped)
                {
                    _mapper.FlashToScreen(logical.Left, logical.Top, out left, out top);
                    _mapper.FlashToScreen(logical.Right, logical.Bottom, out right, out bottom);
                }
                else
                {
                    float vx, vy, vw, vh;
                    _mapper.CalcViewport(out vx, out vy, out vw, out vh);
                    left = (int)(vx + logical.Left / StageW * vw);
                    top = (int)(vy + logical.Top / StageH * vh);
                    right = (int)(vx + logical.Right / StageW * vw);
                    bottom = (int)(vy + logical.Bottom / StageH * vh);
                }
                placementAnchor = Rectangle.FromLTRB(left, top, right, bottom);
            }
            if (placementAnchor != _placementAnchorRect) anchorChanged = true;
            _placementAnchorRect = placementAnchor;

            // DPI 变化不改变 scale（同一物理高下 scale 不变），必须独立跟踪：
            // vh/vw 与定位常量的 CSS px 域 = 物理视口 / dpi。
            bool scaleChanged = Math.Abs(scale - _lastLayoutScale) > 0.001f
                || Math.Abs(dpi - _lastDpiScale) > 0.001f
                || vpWi != _lastVpW || vpHi != _lastVpH;
            if (force || _plan == null || scaleChanged)
            {
                EnsureFonts(scale);
                _lastLayoutScale = scale;
                _lastDpiScale = dpi;
                _lastVpW = vpWi;
                _lastVpH = vpHi;
                // 基准行高保持浮点（12×1.25×scale，如 576 高 → 10，864 高 → 15）——
                // 行内更大 run 字号按 CSS line box 逐行抬高，取整只发生在矩形上。
                float lineH = NativeTooltipLayout.FontPxBase
                    * NativeTooltipLayout.LineHeightEm * scale;
                int insetPx = Math.Max(1, (int)Math.Round(NativeTooltipLayout.ViewportInsetBase * dpi));
                int gapPx = (int)Math.Round(NativeTooltipLayout.AnchorGapBase * dpi);
                int leftClear = placementAnchor.Left - gapPx - (viewport.Left + insetPx);
                int rightClear = (viewport.Right - insetPx) - placementAnchor.Right - gapPx;
                int clearWidthPx = Math.Max(0, Math.Max(leftClear, rightClear));
                var previous = _plan;
                _plan = NativeTooltipLayout.ComputePlan(
                    _doc, CreateLayoutMeasure(), lineH, scale, vpWi, vpHi,
                    _inspectionState, dpi, _layoutOptions, clearWidthPx);
                _offsetPx = previous?.Target == _plan.Target ? Math.Min(_offsetPx, _plan.MaxOffsetPx) : 0;
                readingChanged = previous != null && (previous.Target != _plan.Target
                    || previous.MaxOffsetPx != _plan.MaxOffsetPx
                    || previous.ScrollViewportRect.Size != _plan.ScrollViewportRect.Size);
                SyncFadeElements();
                anchorChanged = true;
            }
            if (_plan == null) return;
            if (anchorChanged || _placedRect.IsEmpty)
            {
                string side;
                _placedRect = NativeTooltipLayout.SolvePlacement(
                    _placementAnchorRect, _anchorScreen, _plan.TipSize, viewport,
                    _lockedSide, _doc.PlacementHint, dpi,
                    _doc.Profile == NativeTooltipProfile.Pinned, out side);
                _lockedSide = side;
                _plan.Side = side;   // parity-compare 提案 C：side 只读公开
                // 整组落到触发点左侧：主框换到右缘、侧栏（desc + sub）转到左侧，
                // 与 Web rich[data-side="left"] 的 row-reverse 同构。stacked 竖排不翻转；
                // pinned 有独立外壳几何。MirrorHorizontally 对自身取逆，可按 Side 幂等调用。
                if (!_plan.Pinned)
                {
                    bool wantMirror = !_plan.Stacked && side == "left";
                    if (wantMirror != _plan.Mirrored) _plan.MirrorHorizontally();
                }
            }
            if (readingChanged && !_notifyingReadingGeometry)
            {
                _notifyingReadingGeometry = true;
                try { ReadingGeometryChanged?.Invoke(); }
                finally { _notifyingReadingGeometry = false; }
            }
        }

        private void FireBounds()
        {
            EventHandler h = BoundsOrVisibilityChanged;
            if (h != null) h(this, EventArgs.Empty);
        }
        private void FireRepaint()
        {
            EventHandler h = RepaintRequested;
            if (h != null) h(this, EventArgs.Empty);
        }

        public void Dispose()
        {
            _pointerMoveTimer.Dispose();
            DisposeFonts();
            foreach (Bitmap b in _iconScaled.Values) if (b != null) b.Dispose();
            _iconScaled.Clear();
            _iconScaledOrder.Clear();
            if (_measureG != null) { _measureG.Dispose(); _measureG = null; }
            if (_measureBmp != null) { _measureBmp.Dispose(); _measureBmp = null; }
            if (_textFormat != null) _textFormat.Dispose();
        }

        #endregion
    }
}
