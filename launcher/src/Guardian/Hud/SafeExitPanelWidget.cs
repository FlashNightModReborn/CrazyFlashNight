using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.Windows.Forms;
using CF7Launcher.Guardian;

namespace CF7Launcher.Guardian.Hud
{
    /// <summary>
    /// 替代 web overlay.html #safe-exit-panel。
    ///
    /// HUD 的 sv 事件只供展示。唯一的退出授权来自 Host 绑定的当前操作。
    /// 保存和确认退出分开，两次均要求同一角色、版本、提交及活动连接。
    /// 位置：与 RightHudLayout 的条件状态槽共用锚点（viewport 右上 right:48px），
    /// Done 状态在同一 252×32 行内展开为“状态 / 取消 / 退出”，不向下新增一行；
    /// 无操作 5 秒后自动取消。悬停暂停这段倒计时，确认阶段总计最多 25 秒。
    /// </summary>
    public class SafeExitPanelWidget : INativeHudWidget, INativeHudPointerSnapshot, IUiDataConsumer
    {
        private const int STATUS_H_BASE = RightHudLayout.StatusSlotHeightBase;
        private const int DONE_AUTO_DISMISS_MS = 5000;
        private const float STATUS_FONT_BASE_PX = 13f;
        private const float BUTTON_FONT_BASE_PX = 13f;

        private enum SaveState { Idle, Saving, Done, Failed }

        private static readonly string[] DONE_KEYS   = { "EXIT_CANCEL", "EXIT_CONFIRM" };
        private static readonly string[] DONE_LABELS = { "取消",        "退出游戏"     };
        private static readonly string[] FAILED_KEYS   = { "EXIT_CANCEL", "SAFEEXIT" };
        private static readonly string[] FAILED_LABELS = { "取消",        "重试"     };

        private readonly Control _anchor;
        private readonly LauncherCommandRouter _router;
        private readonly FlashCoordinateMapper _mapper;
        private volatile bool _gameReady;
        private volatile SaveState _state = SaveState.Idle;
        private volatile bool _armed;        // 仅由 SAFEEXIT click 路径置 true；通用 sv 推送不会显示面板
        private volatile bool _dismissed;
        private bool _checking;
        private LauncherCommandRouter.ExitRequest _attempt;
        private Timer _watchdog;
        private long _idleUntil;
        internal string ReceiptText => _state switch
        {
            SaveState.Saving => _checking ? "退出复核中…" : "存盘中…",
            SaveState.Failed => _checking ? "已存·未退出" : "存盘未确认",
            SaveState.Done => _attempt?.Paused == true ? "已存·已暂停" : "存盘成功",
            _ => ""
        };
        private volatile RightContextSlotOwner _slotOwner = RightContextSlotOwner.Hidden;
        private readonly object _exitAuthorizationGate =
            new object();
        private int _hoverIndex = -1;
        private int _downIndex = -1;         // Down 命中按钮 idx；Click 时若 idx 不匹配则忽略（destructive 操作必需）
        private long _inputGeneration;
        private int _doneAutoDismissRemainingMs;

        public event EventHandler BoundsOrVisibilityChanged;
        public event EventHandler RepaintRequested;
        public event EventHandler AnimationStateChanged;

        public SafeExitPanelWidget(Control anchor, LauncherCommandRouter router)
        {
            if (anchor == null) throw new ArgumentNullException("anchor");
            if (router == null) throw new ArgumentNullException("router");
            _anchor = anchor;
            _router = router;
            _mapper = new FlashCoordinateMapper(anchor, 1024f, 576f);
            _anchor.Resize += delegate { FireBounds(); };
            _anchor.Disposed += delegate
            {
                Abandon("disposed");
                _watchdog?.Dispose();
                _watchdog = null;
            };
        }

        private float Scale { get { return WidgetScaler.GetScale(_mapper); } }
        private int StatusH { get { return WidgetScaler.Px(STATUS_H_BASE, Scale); } }

        internal bool RequestsTransactionDecision
        {
            get { return _gameReady && _armed && !_dismissed; }
        }

        public bool Visible
        {
            // 事务状态只是 demand；只有组合 owner 把 exact transactionDecision 投影回来才可绘制/命中。
            get
            {
                return RequestsTransactionDecision
                    && _slotOwner == RightContextSlotOwner.TransactionDecision;
            }
        }

        internal void ApplySlotOwner(RightContextSlotOwner owner)
        {
            _slotOwner = owner;
            // Reconciliation already owns the layout pass. Do not recursively fire bounds.
            if (owner != RightContextSlotOwner.TransactionDecision && _attempt != null)
                Abandon("slot_lost");
        }

        public void Arm()
        {
            lock (_exitAuthorizationGate)
            {
                ++_inputGeneration;
                _attempt = _router.CurrentSafeExit;
                _checking = _attempt?.Phase == "check";
                _armed = true;
                _dismissed = false;
                _hoverIndex = _downIndex = -1;
                _doneAutoDismissRemainingMs = LauncherCommandRouter.SafeExitTimeoutMs;
                _state = SaveState.Saving;
            }
            FireBounds();
            if (_attempt != null && !Visible) Abandon("hidden");
            if (_attempt != null && _anchor.IsHandleCreated)
            {
                // The HUD animation timer stops under an overlay or while hovering.
                // Keep the wall-clock and disconnect checks on the same UI thread.
                if (_watchdog == null)
                {
                    _watchdog = new Timer { Interval = 200 };
                    _watchdog.Tick += delegate { CheckDeadline(); };
                }
                _watchdog.Start();
            }
            FireAnimationStateChanged();
        }

        internal bool AcceptReceipt(bool final)
        {
            lock (_exitAuthorizationGate)
            {
                if (!Visible || _state != SaveState.Saving || final != _checking) return false;
                ++_inputGeneration;
                if (final) Disarm();
                else
                {
                    _attempt = _router.CurrentSafeExit;
                    _state = SaveState.Done;
                    _hoverIndex = _downIndex = -1;
                    _doneAutoDismissRemainingMs = DONE_AUTO_DISMISS_MS;
                    _idleUntil = _router.NowSafeExitMs() + DONE_AUTO_DISMISS_MS;
                }
            }
            FireBounds();
            FireAnimationStateChanged();
            return true;
        }

        private void Disarm()
        {
            _watchdog?.Stop();
            _attempt = null;
            _armed = false;
            _dismissed = false;
            _state = SaveState.Idle;
            _hoverIndex = -1;
            _downIndex = -1;
            _doneAutoDismissRemainingMs = 0;
        }

        private void Abandon(string reason, bool dismissed = false)
        {
            var attempt = _attempt;
            Disarm();
            _dismissed = dismissed;
            _router.CancelSafeExit(attempt, reason);
        }

        private void Dismiss(string reason)
        {
            bool wasTicking = WantsAnimationTick;
            Abandon(reason, dismissed: true);
            FireBounds();
            if (wasTicking) FireAnimationStateChanged();
        }

        private void CheckDeadline()
        {
            var request = _attempt;
            if (request == null) return;
            if (!_router.SafeExitConnected(request.Generation))
            {
                Dismiss("disconnected");
                return;
            }
            long now = _router.NowSafeExitMs();
            if (_state == SaveState.Saving && now - request.SentAt >= LauncherCommandRouter.SafeExitTimeoutMs)
                FailAttempt();
            else if (_state == SaveState.Done && (now >= request.ReadyUntil || _hoverIndex < 0 && now >= _idleUntil))
                Dismiss("decision_timeout");
        }

        /// <summary>
        /// safeExit 命令未送达时立即结束 Saving。只允许当前显式 armed session
        /// 进入 Failed；普通后台存盘或过期失败回调不能自行拉起面板。
        /// </summary>
        public void FailAttempt()
        {
            bool wasTicking = WantsAnimationTick;
            var attempt = _attempt;
            lock (_exitAuthorizationGate)
            {
                if (!_armed) return;
                _attempt = null;
                _watchdog?.Stop();
                ++_inputGeneration;
                _state = SaveState.Failed;
                _hoverIndex = -1;
                _downIndex = -1;
                _doneAutoDismissRemainingMs = 0;
            }
            _router.CancelSafeExit(attempt, "failed");
            FireBounds();
            if (wasTicking) FireAnimationStateChanged();
        }

        /// <summary>
        /// Consumes the exact armed+Done confirmation once. Raw/replayed EXIT_CONFIRM
        /// commands therefore cannot exit while unarmed, Saving or Failed.
        /// </summary>
        public bool TryAuthorizeExitConfirm()
        {
            CheckDeadline();
            bool wasTicking = WantsAnimationTick;
            lock (_exitAuthorizationGate)
            {
                if (!Visible || _state != SaveState.Done)
                    return false;
                Disarm();
            }
            FireBounds();
            if (wasTicking) FireAnimationStateChanged();
            return true;
        }

        // ── 测试钩子（InternalsVisibleTo("Launcher.Tests")） ──
        internal bool IsArmed { get { return _armed; } }
        internal bool IsDismissed { get { return _dismissed; } }
        internal bool IsDoneState { get { return _state == SaveState.Done; } }
        internal bool IsSavingState { get { return _state == SaveState.Saving; } }
        internal bool IsFailedState { get { return _state == SaveState.Failed; } }
        internal RightContextSlotOwner SlotOwnerForTest { get { return _slotOwner; } }
        internal bool PaintsTransactionDecisionForTest { get { return Visible; } }
        internal bool SlotHitBoxActiveForTest { get { return Visible; } }
        internal int  InternalDownIndex { get { return _downIndex; } set { _downIndex = value; } }
        internal int DoneAutoDismissRemainingMsForTest { get { return _doneAutoDismissRemainingMs; } }
        internal static int DoneAutoDismissMsForTest { get { return DONE_AUTO_DISMISS_MS; } }
        internal void ForceGameReady(bool ready) { _gameReady = ready; }
        internal int HitButtonForTest(int sx, int sy, Rectangle bounds) { return HitButton(sx, sy, bounds); }
        internal void SetHoverForTest(int index) { SetHover(index); }

        /// <summary>
        /// NativeHud 主路与降级 UiData tee 共用此 Host 权威入口；
        /// s / sv 按原始顺序消费，不经过终值快照或跨包去重；一包只提交一次显示变化。
        /// </summary>
        internal void HandleUiData(UiDataPacket packet)
        {
            if (packet == null || packet.IsLegacy) return;
            // The fallback tee can run on the socket thread.
            if (_anchor.IsDisposed) return;
            if (_anchor.InvokeRequired)
            {
                try { _anchor.BeginInvoke(new Action(() => HandleUiData(packet))); }
                catch (InvalidOperationException) { } // Anchor was destroyed.
                return;
            }
            bool wasTicking = WantsAnimationTick;
            bool boundsDirty = false;
            foreach (KeyValuePair<string, string> pair
                in UiDataPacketParser.ParseFrom(packet))
            {
                boundsDirty |= ApplyUiDataPiece(pair.Key, pair.Value);
            }
            CompleteUiDataUpdate(wasTicking, boundsDirty);
        }

        /// <summary>
        /// 提取 Click 分支供测试（绕过 ScreenBounds 依赖）。返回是否真正触发了 dispatch（true=EXIT_CONFIRM 或 dismiss 路径执行了）。
        /// 与 OnMouseEvent.Click 分支语义同步——任何修改都要两边一起改。
        /// </summary>
        internal ClickOutcome TryFireButtonClick(int upIdx)
        {
            CheckDeadline();
            int down = _downIndex;
            _downIndex = -1;
            string[] keys = _state == SaveState.Done
                ? DONE_KEYS
                : (_state == SaveState.Failed ? FAILED_KEYS : null);
            if (keys == null || upIdx < 0 || upIdx >= keys.Length) return ClickOutcome.OutOfRange;
            if (upIdx != down) return ClickOutcome.MismatchedDownUp;
            string key = keys[upIdx];
            if (key == "EXIT_CANCEL")
            {
                Dismiss("user");
                return ClickOutcome.Cancelled;
            }
            if (key == "SAFEEXIT")
            {
                _doneAutoDismissRemainingMs = 0;
                try { _router.Dispatch(key); }
                catch (Exception ex) { LogManager.Log("[SafeExitPanel] retry dispatch failed ex=" + ex.Message); }
                return ClickOutcome.Retried;
            }
            try { _router.Dispatch(key); }
            catch (Exception ex) { LogManager.Log("[SafeExitPanel] dispatch failed key=" + key + " ex=" + ex.Message); }
            return ClickOutcome.Confirmed;
        }

        internal enum ClickOutcome { OutOfRange, MismatchedDownUp, Cancelled, Confirmed, Retried }

        public bool WantsAnimationTick
        {
            get
            {
                return Visible && _doneAutoDismissRemainingMs > 0
                    && (_state == SaveState.Saving || _state == SaveState.Done && _hoverIndex < 0);
            }
        }

        public void Tick(int deltaMs)
        {
            CheckDeadline();
            if (!WantsAnimationTick || deltaMs <= 0) return;
            _doneAutoDismissRemainingMs -= deltaMs;
            if (_doneAutoDismissRemainingMs > 0) return;
            if (_state == SaveState.Saving) { FailAttempt(); return; }
            // 超时等价于安全取消：只收起二级确认，不执行退出。玩家仍可再次点 × 重开。
            Dismiss("idle");
        }

        public Rectangle ScreenBounds
        {
            get
            {
                if (!Visible) return Rectangle.Empty;
                if (_anchor == null || !_anchor.IsHandleCreated) return Rectangle.Empty;
                try
                {
                    int totalH = StatusH;
                    Rectangle viewport = RightHudLayout.GetViewportRect(_anchor, _mapper);
                    return RightHudLayout.SafeExitRectFromViewport(viewport, RightHudLayout.ScaleForViewport(viewport), totalH);
                }
                catch { return Rectangle.Empty; }
            }
        }

        public void Paint(Graphics g, float dpr, Point hudOrigin)
        {
            Rectangle r = ScreenBounds;
            if (r.Width <= 0 || r.Height <= 0) return;
            int localX = r.X - hudOrigin.X;
            int localY = r.Y - hudOrigin.Y;
            int statusH = StatusH;
            float scale = Scale;
            float statusFontPx = WidgetScaler.Pxf(STATUS_FONT_BASE_PX, scale);
            float buttonFontPx = WidgetScaler.Pxf(BUTTON_FONT_BASE_PX, scale);

            using (SolidBrush fg          = new SolidBrush(NativeHudTheme.TextPrimary))
            using (SolidBrush fgHover     = new SolidBrush(NativeHudTheme.TextPrimary))
            using (Font statusFont        = NativeHudFonts.CreateUiFont(statusFontPx, FontStyle.Bold, GraphicsUnit.Pixel))
            using (Font buttonFont        = NativeHudFonts.CreateUiFont(buttonFontPx, FontStyle.Regular, GraphicsUnit.Pixel))
            using (StringFormat fmt       = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center })
            {
                TextRenderingHint prevHint = g.TextRenderingHint;
                g.TextRenderingHint = TextRenderingHint.AntiAlias;
                try
                {
                    bool hasActions = _state == SaveState.Done || _state == SaveState.Failed;
                    int statusW = hasActions ? Math.Max(1, (int)Math.Round(r.Width * 0.4)) : r.Width;
                    Rectangle statusRect = new Rectangle(localX, localY, statusW, statusH);
                    bool saving = _state == SaveState.Saving;
                    bool failed = _state == SaveState.Failed;
                    Color accent = failed
                        ? NativeHudTheme.Danger
                        : (saving ? NativeHudTheme.Warning : NativeHudTheme.Success);
                    Color statusFill = NativeHudTheme.Blend(NativeHudTheme.PanelFillDense,
                        accent, 0.14f, 238);
                    NativeHudTheme.DrawPanel(g, statusRect, scale, statusFill,
                        accent, true);
                    string statusText = ReceiptText;
                    g.DrawString(statusText, statusFont, fg, statusRect, fmt);

                    if (hasActions)
                    {
                        string[] labels = failed ? FAILED_LABELS : DONE_LABELS;
                        int buttonAreaX = statusRect.Right;
                        int buttonAreaW = Math.Max(1, r.Right - hudOrigin.X - buttonAreaX);
                        int btnW = buttonAreaW / labels.Length;
                        for (int i = 0; i < labels.Length; i++)
                        {
                            int bx = buttonAreaX + i * btnW;
                            int bw = (i == labels.Length - 1) ? (buttonAreaW - i * btnW) : btnW;
                            Rectangle btn = new Rectangle(bx, localY, bw, statusH);
                            bool hover = (i == _hoverIndex);
                            NativeHudTheme.DrawButton(g, btn, scale, hover, false, false, !failed && i == 1);
                            string label = failed && _checking && i == 1 ? "重新存盘" : labels[i];
                            g.DrawString(label, buttonFont, hover ? fgHover : (Brush)fg, btn, fmt);
                        }
                    }
                }
                finally { g.TextRenderingHint = prevHint; }
            }
        }

        public bool TryHitTest(Point screenPt) { return ScreenBounds.Contains(screenPt); }
        public object CapturePointerTarget(Point screen) => Visible && TryHitTest(screen)
            ? (_inputGeneration,_armed,_state,_slotOwner,HitButton(screen.X,screen.Y,ScreenBounds)) : null;

        public void OnMouseEvent(MouseEventArgs e, MouseEventKind kind)
        {
            Rectangle r = ScreenBounds;
            if (r.Width <= 0 || r.Height <= 0) return;

            int idx = HitButton(e.X, e.Y, r);
            switch (kind)
            {
                case MouseEventKind.Move:
                case MouseEventKind.Enter:
                    SetHover(idx);
                    break;
                case MouseEventKind.Leave:
                    SetHover(-1);
                    break;
                case MouseEventKind.Cancel:
                    bool hadDown = _downIndex >= 0;
                    _downIndex = -1;
                    if (_hoverIndex >= 0) SetHover(-1);
                    else if (hadDown) FireRepaint();
                    break;
                case MouseEventKind.Down:
                    // 只在左键 down 命中按钮才记录 anchor；其他情况 reset 防 stale 状态。
                    _downIndex = (e.Button == MouseButtons.Left) ? idx : -1;
                    break;
                case MouseEventKind.Up:
                    // Up 不触发动作；逻辑发生在 Click。这里只在左键 up 时清除 down anchor。
                    if (e.Button == MouseButtons.Left)
                    {
                        // 不要在这里清 _downIndex——下面 Click 还要用；改在 Click 末尾清。
                    }
                    break;
                case MouseEventKind.Click:
                    // button-level Down/Up 匹配 + 取消/退出分发，全部走 TryFireButtonClick 这一份逻辑（测试覆盖）
                    TryFireButtonClick(idx);
                    break;
            }
        }

        private int HitButton(int sx, int sy, Rectangle r)
        {
            if (_state != SaveState.Done && _state != SaveState.Failed) return -1;
            if (sy < r.Y || sy >= r.Bottom) return -1;
            int statusW = Math.Max(1, (int)Math.Round(r.Width * 0.4));
            int buttonAreaX = r.X + statusW;
            if (sx < buttonAreaX || sx >= r.Right) return -1;
            int buttonAreaW = r.Right - buttonAreaX;
            int buttonCount = 2;
            int btnW = buttonAreaW / buttonCount;
            if (btnW <= 0) return -1;
            int relX = sx - buttonAreaX;
            int idx = relX / btnW;
            if (idx >= buttonCount) idx = buttonCount - 1;
            if (idx < 0 || idx >= buttonCount) return -1;
            return idx;
        }

        private void SetHover(int idx)
        {
            if (_hoverIndex == idx) return;
            CheckDeadline();
            if (!Visible) return;
            bool wasTicking = WantsAnimationTick;
            if (_state == SaveState.Done && _attempt != null)
            {
                long now = _router.NowSafeExitMs();
                if (idx < 0) _idleUntil = now + _doneAutoDismissRemainingMs;
                else if (_hoverIndex < 0)
                    _doneAutoDismissRemainingMs = (int)Math.Min(_doneAutoDismissRemainingMs, Math.Max(0, _idleUntil - now));
            }
            _hoverIndex = idx;
            FireRepaint();
            if (wasTicking != WantsAnimationTick) FireAnimationStateChanged();
        }

        public void OnUiDataChanged(IReadOnlyDictionary<string, string> snapshot, ISet<string> changedKeys)
        {
            bool wasTicking = WantsAnimationTick;
            bool boundsDirty = false;
            string piece;
            if (changedKeys.Contains("s") && snapshot.TryGetValue("s", out piece))
                boundsDirty |= ApplyUiDataPiece("s", piece);
            CompleteUiDataUpdate(wasTicking, boundsDirty);
        }

        private bool ApplyUiDataPiece(string key, string piece)
        {
            if (key == "s")
            {
                bool ready = UiValueParser.ParseUiBoolValue(piece);
                if (ready != _gameReady || !ready && _armed)
                {
                    _gameReady = ready;
                    if (!ready) Abandon("not_ready");
                    return true;
                }
            }
            return false;
        }

        private void CompleteUiDataUpdate(bool wasTicking, bool boundsDirty)
        {
            if (boundsDirty) FireBounds();
            if (wasTicking != WantsAnimationTick) FireAnimationStateChanged();
        }

        private void FireBounds() { EventHandler h = BoundsOrVisibilityChanged; if (h != null) h(this, EventArgs.Empty); }
        private void FireRepaint() { EventHandler h = RepaintRequested; if (h != null) h(this, EventArgs.Empty); }
        private void FireAnimationStateChanged() { EventHandler h = AnimationStateChanged; if (h != null) h(this, EventArgs.Empty); }
    }
}
