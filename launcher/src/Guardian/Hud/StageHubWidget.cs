using System;
using System.Collections.Generic;
using System.Drawing;
using System.Windows.Forms;
using CF7Launcher.Diagnostic;
using CF7Launcher.Guardian;
using CF7Launcher.Guardian.Hud.Loot;
using CF7Launcher.Guardian.Hud.PlayerInfo;
using CF7Launcher.Tasks;

namespace CF7Launcher.Guardian.Hud
{
    /// <summary>
    /// 承载关卡决策按钮的 widget 暴露给 NativeHudOverlay 的滞留点击时间边界。
    /// 任何早于当前决策版本/呈现边界排队的历史点击都将被 NativeHudOverlay 拒收。
    /// </summary>
    internal interface IStageDecisionInputBoundary
    {
        uint InputBoundaryTick { get; }
    }

    /// <summary>
    /// 中上区独立关卡中枢（docs/关卡中枢-作战态势与关卡决策-ADR-2026-12-10.md）。
    ///
    /// - 一个版位，两条正交轴：作战态势投影（StageObjectiveStore）与关卡决策权威（StageOutcomeState）
    ///   彼此独立，分别控制“作战信息显示／冻结”与“当前决策动作”。
    /// - 按需显示：单波不计时普通关且无计时池／次要目标／决策时隐藏、零占位。
    /// - 作战态：22px 主条 + 按需 18px 极细副条（合计 40px），全穿透（TryHitTest 返回 false）。
    /// - 决策态：承载复活（含普通地图与胜利后阵亡）、胜利内嵌 3 行分页交付、待领奖励、返回失败，
    ///   并按统一 700ms 重布防规则接入 KeyboardHook 回车免鼠标主动作通道。
    /// </summary>
    public sealed partial class StageHubWidget :
        INativeHudWidget,
        INativeHudPointerSnapshot,
        INativeHudCompositeBoundsProvider,
        IStageOutcomePresenter,
        IStageReturnPresenter,
        IStageOutcomeIntentFeedback,
        IStageDecisionInputBoundary,
        IStageObjectiveSink,
        INativeHudResumable,
        IDisposable
    {
        // ---- 布局基准（1024×576 设计坐标） ----
        internal const int CombatMainHeightBase = 22;
        internal const int CombatSubHeightBase = 18;
        internal const int CombatTotalWithSubBase = CombatMainHeightBase + CombatSubHeightBase; // 40
        internal const int CombatCompactWidthBase = 316;
        internal const int CombatSubWidthBase = 368;
        internal const int DecisionHeaderHeightBase = 18;
        internal const int DecisionBodyHeightBase = 44;
        internal const int DecisionWidthBase = 368;
        internal const int DecisionInlineWidthBase = 392;
        internal const int ReturnPageSize = 3;
        internal const int ReturnRowHeightBase = 20;
        internal const int ReturnFooterHeightBase = 20;
        internal const int ArmingDurationMs = 700;
        private const int BreathCycleMs = 1400;
        private const int BreathReducedCycleMs = 2600;
        private const int MaxWidthBase = RightHudLayout.PreferredNotchMaxWidthBase; // 400

        private readonly Control _anchor;
        private readonly FlashCoordinateMapper _mapper;
        private readonly LootIconCatalog _itemIcons;
        private readonly string _npcPortraitDirectory;
        private readonly StageObjectiveStore _objective = new StageObjectiveStore();
        private readonly EventHandler _zoneChanged;

        private Func<bool> _isNotchCoveringProbe;
        private Func<bool> _isBlockingInteractionProbe;
        private Action<string> _requestAuthoritativeSync;

        private bool _stageBridgeReady;
        private bool _hostSuppressed;
        private StageOutcomeState _stageOutcomeState;
        private int _breathElapsedMs;
        private int _armingRemainingMs;
        private bool _armingActive;
        private bool _wasOccluded;
        private float _lastReportedBottom;

        private string _inflightRunId;
        private int _inflightRevision;
        private string _inflightIntent;
        private string _sendFailureBanner;
        private string _pendingSyncId;
        private int _syncRemainingMs;
        private const int FirstSyncMs = 2500;
        private const int RetrySyncMs = 5000;

        private volatile StageHubHotkeySnapshot _hotkeySnapshot = StageHubHotkeySnapshot.Inactive;

        public event EventHandler BoundsOrVisibilityChanged;
        public event EventHandler RepaintRequested;
        public event EventHandler AnimationStateChanged;
        public event Action<string, string, int> IntentRequested;
        public event Action<string, int, string, string> ReturnRequested;

        internal uint InputBoundaryTick { get; private set; } = unchecked((uint)Environment.TickCount);
        uint IStageDecisionInputBoundary.InputBoundaryTick => InputBoundaryTick;

        public StageHubWidget(
            Control anchor,
            LootIconCatalog itemIcons = null,
            string npcPortraitDirectory = null)
        {
            _anchor = anchor ?? throw new ArgumentNullException("anchor");
            _mapper = new FlashCoordinateMapper(anchor, 1024f, 576f);
            _itemIcons = itemIcons;
            _npcPortraitDirectory = npcPortraitDirectory ?? "";
            _zoneChanged = delegate { FireBoundsIfTopChanged(); };
            HudZoneLayout.Changed += _zoneChanged;
            _anchor.Resize += delegate { FireBounds(); };
        }

        internal void SetOverlayOcclusionProbes(
            Func<bool> isNotchCovering,
            Func<bool> isBlockingInteraction = null,
            Action<string> requestAuthoritativeSync = null)
        {
            _isNotchCoveringProbe = isNotchCovering;
            _isBlockingInteractionProbe = isBlockingInteraction;
            _requestAuthoritativeSync = requestAuthoritativeSync;
            RefreshHotkeySnapshot();
        }

        // ---- 正交状态轴 ----

        /// <summary>当前是否处于需要关卡决策交互的态（优先于作战态势与右上 SafeExit）。</summary>
        public bool RequestsStageDecision =>
            _stageBridgeReady && _stageOutcomeState != null && _stageOutcomeState.ShouldDisplay;

        /// <summary>作战信息是否应处于冻结态（victory / failure / 非 none 结算）。</summary>
        internal bool IsCombatFrozen =>
            _stageOutcomeState != null
            && (_stageOutcomeState.Outcome != "active"
                || _stageOutcomeState.Settlement != "none");

        /// <summary>结算已接管（prepared / web_active / claimed 等），绝不因 !ShouldDisplay 回闪作战条。</summary>
        internal bool IsCombatSuppressedBySettlement =>
            _stageOutcomeState != null && _stageOutcomeState.Settlement != "none";

        internal bool ShowsCombatBar =>
            !RequestsStageDecision && !IsCombatSuppressedBySettlement && _objective.ShouldShowCombatBar;

        internal bool ShowsDecisionCombatHeader =>
            RequestsStageDecision && _objective.HasAnyCombatHeaderData && !IsCombatSuppressedBySettlement;

        public bool Visible =>
            _anchor != null && _anchor.IsHandleCreated && !_hostSuppressed
            && (RequestsStageDecision || ShowsCombatBar);

        public bool WantsAnimationTick
        {
            get
            {
                if (!Visible) return false;
                if (_armingActive && _armingRemainingMs > 0) return true;
                if (_inflightIntent != null && _requestAuthoritativeSync != null) return true;
                if (_objective.HasActiveAnnounce) return true;
                if (_stageOutcomeState != null && _stageOutcomeState.Life == "reviving") return true;
                string motion = CurrentMotionMode;
                if (motion != "static" && _objective.HasCriticalFailTimer && !IsCombatFrozen)
                    return true;
                return false;
            }
        }

        internal static string CurrentMotionMode => PlayerHudMotionSettings.Mode ?? "full";

        public Rectangle ScreenBounds
        {
            get
            {
                if (!Visible) return Rectangle.Empty;
                return ComputeBounds();
            }
        }

        public Rectangle CompositeBounds => ScreenBounds;

        private Rectangle ComputeBounds()
        {
            try
            {
                Point origin = _anchor.PointToScreen(Point.Empty);
                float vpX, vpY, vpW, vpH;
                _mapper.CalcViewport(out vpX, out vpY, out vpW, out vpH);
                float scale = GetScale(vpH);
                int wBase = ComputeWidthBase();
                int hBase = ComputeHeightBase();
                if (wBase <= 0 || hBase <= 0) return Rectangle.Empty;
                int w = Math.Min(Px(wBase, scale), Math.Max(1, (int)vpW));
                int h = Px(hBase, scale);
                int topPx = Px((int)Math.Ceiling(HudZoneLayout.StageHubTop()), scale);
                int x = origin.X + (int)vpX + Math.Max(0, ((int)vpW - w) / 2);
                int y = origin.Y + (int)vpY + topPx;
                return new Rectangle(x, y, Math.Max(1, w), Math.Max(1, h));
            }
            catch { return Rectangle.Empty; }
        }

        internal int ComputeWidthBase()
        {
            if (RequestsStageDecision)
            {
                return IsOrdinaryVictory(_stageOutcomeState) ? DecisionInlineWidthBase : DecisionWidthBase;
            }
            if (ShowsCombatBar)
            {
                // 长标题叠加倒计时才借用决策宽度，避免共用前缀的关名只剩一两个字。
                int nameLength = _objective.HasLocation ? _stageOutcomeState.StageName.Length : 0;
                bool timed = _objective.HasLocation && _objective.Wave?.HasTimer == true;
                if (timed && nameLength > 8) return Math.Min(DecisionInlineWidthBase, MaxWidthBase);
                bool wide = _objective.HasSubRow || timed || nameLength > 10;
                return wide ? CombatSubWidthBase : CombatCompactWidthBase;
            }
            return 0;
        }

        internal int ComputeHeightBase()
        {
            if (RequestsStageDecision)
            {
                int h = DecisionBodyHeightBase;
                if (ShowsDecisionCombatHeader) h += DecisionHeaderHeightBase;
                if (HasReturnFooter)
                {
                    int visibleRows = CurrentInlineReturnPageRowCount();
                    h += visibleRows * ReturnRowHeightBase + ReturnFooterHeightBase + 6;
                }
                else if (!string.IsNullOrEmpty(_sendFailureBanner))
                {
                    h += 16;
                }
                return h;
            }
            if (ShowsCombatBar)
            {
                return _objective.HasSubRow ? CombatTotalWithSubBase : CombatMainHeightBase;
            }
            return 0;
        }

        public void SetHostSuppressed(bool suppressed)
        {
            if (_hostSuppressed == suppressed) return;
            _hostSuppressed = suppressed;
            if (suppressed)
            {
                ClearPointerDown();
                _hover = NoHit();
            }
            else if (RequestsStageDecision)
            {
                // 面板关闭或窗口恢复前台后重新 700ms 布防，并主动刷新一次权威投影（如刚在设置里改过 Enter 键位）
                RestartArming();
                InputBoundaryTick = unchecked((uint)Environment.TickCount);
                _requestAuthoritativeSync?.Invoke(_pendingSyncId);
            }
            RefreshHotkeySnapshot();
            FireBounds();
            FireAnimState();
        }

        /// <summary>
        /// 外部上下文切换（对白刚关闭、刘海浮层刚收起等）触发统一 700ms 重布防。
        /// </summary>
        public void NotifyContextChanged()
        {
            if (MarshalToUi(NotifyContextChanged)) return;
            if (RequestsStageDecision)
            {
                RestartArming();
                InputBoundaryTick = unchecked((uint)Environment.TickCount);
            }
            RefreshHotkeySnapshot();
            FireAnimState();
            FireRepaint();
        }

        /// <summary>
        /// 响应遮挡状态变化（刘海展开/收起、对话/NPC菜单/安全退出显示/隐藏）：
        /// 被遮挡时立刻撤销热键快照；从遮挡恢复为可见时触发 700ms 重布防。
        /// </summary>
        public void NotifyOcclusionChanged()
        {
            if (MarshalToUi(NotifyOcclusionChanged)) return;
            bool occluded = (_isNotchCoveringProbe != null && _isNotchCoveringProbe())
                || (_isBlockingInteractionProbe != null && _isBlockingInteractionProbe());
            bool recovered = _wasOccluded && !occluded;
            _wasOccluded = occluded;
            if (recovered)
            {
                NotifyContextChanged();
                return;
            }
            RefreshHotkeySnapshot();
            FireRepaint();
        }

        public void Tick(int deltaMs)
        {
            int dt = Math.Max(1, deltaMs);
            bool needsPaint = false;
            bool armingJustFinished = false;

            if (_armingActive && _armingRemainingMs > 0)
            {
                _armingRemainingMs -= dt;
                if (_armingRemainingMs <= 0)
                {
                    _armingRemainingMs = 0;
                    _armingActive = false;
                    armingJustFinished = true;
                }
                needsPaint = true;
            }

            if (_inflightIntent != null && _requestAuthoritativeSync != null)
            {
                _syncRemainingMs -= dt;
                if (_syncRemainingMs <= 0)
                {
                    _syncRemainingMs = RetrySyncMs;
                    // 丢回包时只重查，不重发复活、返回、交付或领奖。
                    _pendingSyncId ??= "sync." + Guid.NewGuid().ToString("N");
                    if (_sendFailureBanner == null)
                    {
                        _sendFailureBanner = "正在核对操作结果…";
                        FireBounds();
                        needsPaint = true;
                    }
                    _requestAuthoritativeSync(_pendingSyncId);
                }
            }

            if (_objective.Tick(dt))
            {
                needsPaint = true;
            }

            string motion = CurrentMotionMode;
            if (motion != "static")
            {
                bool hasBreath = _objective.HasCriticalFailTimer && !IsCombatFrozen;
                bool hasRevivingDots = _stageOutcomeState != null && _stageOutcomeState.Life == "reviving";
                if (hasBreath || hasRevivingDots)
                {
                    int cycle = motion == "reduced" ? BreathReducedCycleMs : BreathCycleMs;
                    _breathElapsedMs = (_breathElapsedMs + dt) % Math.Max(1, cycle);
                    needsPaint = true;
                }
            }

            if (armingJustFinished)
            {
                RefreshHotkeySnapshot();
            }

            if (needsPaint) FireRepaint();
            FireAnimState();
        }

        // ---- IStageObjectiveSink（可从 socket 线程调用，自动 marshal 到 UI 线程） ----

        public void ApplyStageLocation(StageLocationSnapshot location)
        {
            if (location == null || MarshalToUi(() => ApplyStageLocation(location))) return;
            if (IsCombatFrozen || _stageOutcomeState?.RunId != location.RunId) return;
            var previous = _objective.Location;
            int prevH = ComputeHeightBase();
            int prevW = ComputeWidthBase();
            if (!_objective.ApplyLocation(location)) return;
            if (FocusTrace.Enabled && (previous?.Index != location.Index || previous?.State != location.State
                || previous?.Wave?.Wave != location.Wave?.Wave))
                FocusTrace.Record("stage.location", new { location.RunId, location.Index, location.Total,
                    phase = location.State.ToString(), wave = location.Wave?.Wave, waves = location.Wave?.TotalWaves,
                    visible = Visible, progress = _objective.HasLocation ? LocationProgress() : "" });
            if (prevH != ComputeHeightBase() || prevW != ComputeWidthBase()) FireBounds();
            else FireRepaint();
            FireAnimState();
        }

        public void ApplyWaveUpdate(StageWaveSnapshot wave)
        {
            if (wave == null) return;
            if (MarshalToUi(() => ApplyWaveUpdate(wave))) return;
            // R9：进入胜利/失败或非 none 结算后，忽略迟到 W 报文
            if (IsCombatFrozen || _objective.Location != null) return;
            bool hadDemandBefore = ShowsCombatBar;
            int prevH = ComputeHeightBase();
            int prevW = ComputeWidthBase();
            _objective.ApplyWave(wave);
            bool demandAfter = ShowsCombatBar;
            if (hadDemandBefore != demandAfter || prevH != ComputeHeightBase() || prevW != ComputeWidthBase())
                FireBounds();
            else
                FireRepaint();
            FireAnimState();
        }

        public void ClearWave()
        {
            if (MarshalToUi(ClearWave)) return;
            // 已绑定子图由同局的 cleared / leave 收口，旧 W隐藏 不能清掉新房。
            if (IsCombatFrozen || _objective.Location != null) return;
            bool hadDemandBefore = ShowsCombatBar;
            int prevH = ComputeHeightBase();
            bool cleared = _objective.ClearWave();
            cleared |= _objective.ClearSecondaryObjective(StageSecondaryObjective.StageId);
            if (!cleared) return;
            if (hadDemandBefore != ShowsCombatBar || prevH != ComputeHeightBase())
                FireBounds();
            else
                FireRepaint();
            FireAnimState();
        }

        public void UpsertTimerPool(string id, int remainingSeconds, string label)
        {
            if (string.IsNullOrEmpty(id)) return;
            if (MarshalToUi(() => UpsertTimerPool(id, remainingSeconds, label))) return;
            if (IsCombatFrozen || _objective.RoomEnded) return;
            bool hadDemandBefore = ShowsCombatBar;
            int prevH = ComputeHeightBase();
            int prevW = ComputeWidthBase();
            _objective.UpsertTimerPool(id, remainingSeconds, label);
            if (hadDemandBefore != ShowsCombatBar || prevH != ComputeHeightBase() || prevW != ComputeWidthBase())
                FireBounds();
            else
                FireRepaint();
            FireAnimState();
        }

        public void ClearTimerPool(string id)
        {
            if (string.IsNullOrEmpty(id)) return;
            if (MarshalToUi(() => ClearTimerPool(id))) return;
            bool hadDemandBefore = ShowsCombatBar;
            int prevH = ComputeHeightBase();
            if (!_objective.ClearTimerPool(id)) return;
            if (hadDemandBefore != ShowsCombatBar || prevH != ComputeHeightBase())
                FireBounds();
            else
                FireRepaint();
            FireAnimState();
        }

        public void ClearAllTimerPools()
        {
            if (MarshalToUi(ClearAllTimerPools)) return;
            // R9：T! 始终清空计时池（不推断失败原因）
            bool hadDemandBefore = ShowsCombatBar;
            int prevH = ComputeHeightBase();
            if (!_objective.ClearAllTimerPools()) return;
            if (hadDemandBefore != ShowsCombatBar || prevH != ComputeHeightBase())
                FireBounds();
            else
                FireRepaint();
            FireAnimState();
        }

        public void ResetOnDisconnect()
        {
            if (MarshalToUi(ResetOnDisconnect)) return;
            bool changed = _objective.ClearAll();
            ClearInflightLock();
            _sendFailureBanner = null;
            if (changed)
            {
                FireBounds();
                FireAnimState();
            }
        }

        public void SetStageObjective(StageSecondaryObjective objective)
        {
            if (objective == null) ClearSecondaryObjective(StageSecondaryObjective.StageId);
            else UpsertSecondaryObjective(objective.Id, objective.Label, objective.StatusText, objective.Kind);
        }

        /// <summary>关卡机制与计时池共用 18px 副行。</summary>
        public void UpsertSecondaryObjective(string id, string label, string statusText, StageSecondaryObjectiveKind kind)
        {
            if (MarshalToUi(() => UpsertSecondaryObjective(id, label, statusText, kind))) return;
            if (IsCombatFrozen || _objective.RoomEnded) return;
            bool hadDemandBefore = ShowsCombatBar;
            int prevH = ComputeHeightBase();
            _objective.UpsertSecondaryObjective(id, label, statusText, kind);
            if (hadDemandBefore != ShowsCombatBar || prevH != ComputeHeightBase())
                FireBounds();
            else
                FireRepaint();
            FireAnimState();
        }

        public void ClearSecondaryObjective(string id)
        {
            if (MarshalToUi(() => ClearSecondaryObjective(id))) return;
            bool hadDemandBefore = ShowsCombatBar;
            int prevH = ComputeHeightBase();
            if (!_objective.ClearSecondaryObjective(id)) return;
            if (hadDemandBefore != ShowsCombatBar || prevH != ComputeHeightBase())
                FireBounds();
            else
                FireRepaint();
            FireAnimState();
        }

        // ---- 命中测试与鼠标路由 ----

        public bool TryHitTest(Point screenPt)
        {
            // 作战态与复活中全穿透；胜利正文拦截点按，只有明确按钮能离场。
            if (!Visible || !RequestsStageDecision) return false;
            if (_stageOutcomeState != null && _stageOutcomeState.Life == "reviving") return false;
            Rectangle bounds = ScreenBounds;
            if (!bounds.Contains(screenPt)) return false;
            return HitTest(screenPt).Kind != HitKind.None;
        }

        public object CapturePointerTarget(Point screen)
        {
            if (!Visible || !RequestsStageDecision) return null;
            HitInfo hit = HitTest(screen);
            if (hit.Kind == HitKind.None) return null;
            return BuildPointerSnapshot(hit);
        }

        public void OnMouseEvent(MouseEventArgs e, MouseEventKind kind)
        {
            if (!Visible || !RequestsStageDecision)
            {
                ClearPointerDown();
                _hover = NoHit();
                return;
            }

            Point pt = e != null ? new Point(e.X, e.Y) : Point.Empty;
            HitInfo hit = kind == MouseEventKind.Leave || kind == MouseEventKind.Cancel ? NoHit() : HitTest(pt);

            switch (kind)
            {
                case MouseEventKind.Enter:
                case MouseEventKind.Move:
                    if (!SameHit(_hover, hit))
                    {
                        _hover = hit;
                        FireRepaint();
                    }
                    break;
                case MouseEventKind.Leave:
                    if (_hover.Kind != HitKind.None)
                    {
                        _hover = NoHit();
                        FireRepaint();
                    }
                    break;
                case MouseEventKind.Down:
                    SetPointerDown(e != null && e.Button == MouseButtons.Left ? hit : NoHit());
                    FireRepaint();
                    break;
                case MouseEventKind.Up:
                    FireRepaint();
                    break;
                case MouseEventKind.Click:
                    bool matches = e != null && e.Button == MouseButtons.Left && PointerDownMatches(hit);
                    ClearPointerDown();
                    if (matches) DispatchHit(hit);
                    FireRepaint();
                    break;
                case MouseEventKind.Cancel:
                    _hover = NoHit();
                    ClearPointerDown();
                    FireRepaint();
                    break;
            }
        }

        // ---- 工具方法与布局上报 ----

        private void ReportLayoutBottom()
        {
            if (!Visible)
            {
                _lastReportedBottom = 0f;
                HudZoneLayout.ReportStageHubBottom(0f);
                return;
            }
            float hBase = ComputeHeightBase();
            if (hBase <= 0f)
            {
                _lastReportedBottom = 0f;
                HudZoneLayout.ReportStageHubBottom(0f);
                return;
            }
            float bottom = HudZoneLayout.StageHubTop() + hBase;
            _lastReportedBottom = bottom;
            HudZoneLayout.ReportStageHubBottom(bottom);
        }

        private void FireBounds()
        {
            ReportLayoutBottom();
            BoundsOrVisibilityChanged?.Invoke(this, EventArgs.Empty);
        }

        private void FireBoundsIfTopChanged()
        {
            if (!Visible) return;
            float prev = _lastReportedBottom;
            ReportLayoutBottom();
            if (Math.Abs(prev - _lastReportedBottom) >= 0.25f)
                BoundsOrVisibilityChanged?.Invoke(this, EventArgs.Empty);
        }

        private void FireRepaint() => RepaintRequested?.Invoke(this, EventArgs.Empty);
        private void FireAnimState() => AnimationStateChanged?.Invoke(this, EventArgs.Empty);

        private bool MarshalToUi(Action action)
        {
            if (_anchor == null || _anchor.IsDisposed) return true;
            if (!_anchor.IsHandleCreated || !_anchor.InvokeRequired) return false;
            try { _anchor.BeginInvoke(action); }
            catch { }
            return true;
        }

        private static float GetScale(float vpH) =>
            vpH > 0f ? Math.Max(WidgetScaler.MIN_SCALE, vpH / WidgetScaler.DESIGN_HEIGHT) : 1f;

        private static int Px(int basePx, float scale) =>
            Math.Max(1, (int)Math.Round(basePx * scale));

        private static float Pxf(float basePx, float scale) =>
            Math.Max(1f, basePx * scale);

        public void Dispose()
        {
            HudZoneLayout.Changed -= _zoneChanged;
            HudZoneLayout.ReportStageHubBottom(0f);
            DisposePaintResources();
            DisposeReturnPortraits();
        }

        // ---- 测试观测接口 ----
        internal StageObjectiveStore ObjectiveForTest => _objective;
        internal StageOutcomeState StageOutcomeForTest => _stageOutcomeState;
        internal bool IsArmingForTest => _armingActive && _armingRemainingMs > 0;
        internal int ArmingRemainingMsForTest => _armingRemainingMs;
        internal bool HasInflightIntentForTest => !string.IsNullOrEmpty(_inflightIntent);
        internal string SendFailureBannerForTest => _sendFailureBanner;
        internal string PrimaryHotkeyActionIdForTest => _hotkeySnapshot.Active ? _hotkeySnapshot.ActionId : null;
        internal bool PrimaryHotkeyArmedForTest => _hotkeySnapshot.Active && _hotkeySnapshot.Armed;
    }
}
