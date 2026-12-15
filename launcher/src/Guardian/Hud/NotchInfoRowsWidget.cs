using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Windows.Forms;
using CF7Launcher.Guardian;

namespace CF7Launcher.Guardian.Hud
{
    /// <summary>
    /// 拆离自 NotchWidget 的下层只读信息行栈（瞬时通知、游戏飘字 N game、面板操作回执 panel_toast、常驻 font_pack）。
    ///
    /// 依据 docs/关卡中枢-作战态势与关卡决策-ADR-2026-12-10.md R1/R2：
    /// - 纵向位于 StageHubWidget 之下、PlayerHudReceiptWidget 与 Combo 之上；
    /// - Z 序位于 NotchWidget 浮层之下，展开刘海工具栏/子菜单/图表时被浮层覆盖而不推动布局；
    /// - 全穿透（TryHitTest 恒为 false），不拦截下层鼠标。
    /// </summary>
    public sealed class NotchInfoRowsWidget : INativeHudWidget, IDisposable
    {
        internal const int RowH = 20;
        internal const int RowGap = 2;
        internal const int MaxRows = 4;
        internal const int TransientLifetimeMs = 4000;
        internal const int GameTransientLifetimeMs = 3000;
        internal const int GameThrottleMs = 350;
        internal const int MaxGameRows = 4;
        internal const int FadeInMs = 300;
        internal const int FadeOutMs = 800;
        private const int StableRefreshMs = 250;

        private sealed class GameNoticeQueueItem
        {
            public string Text;
            public Color Color;
            public int Count;
        }

        private readonly Control _anchor;
        private readonly FlashCoordinateMapper _mapper;
        private readonly List<NotchInfoRow> _infoRows = new List<NotchInfoRow>();
        private readonly List<GameNoticeQueueItem> _gameQueue = new List<GameNoticeQueueItem>();
        private readonly EventHandler _zoneChanged;

        private bool _panelSuspended;
        private int _gameThrottleRemainingMs;
        private int _gameNoticeSerial;
        private int _stableRefreshElapsedMs;
        private float _lastReportedBottom;

        private float _paintFontScale;
        private Font _infoFont;
        private Font _gameInfoFont;

        public event EventHandler BoundsOrVisibilityChanged;
        public event EventHandler RepaintRequested;
        public event EventHandler AnimationStateChanged;

        public NotchInfoRowsWidget(Control anchor)
        {
            _anchor = anchor ?? throw new ArgumentNullException("anchor");
            _mapper = new FlashCoordinateMapper(anchor, 1024f, 576f);
            _zoneChanged = delegate { FireBoundsOnly(); };
            HudZoneLayout.Changed += _zoneChanged;
            _anchor.Resize += delegate { FireBounds(); };
        }

        public bool Visible => _anchor != null && _anchor.IsHandleCreated && _infoRows.Count > 0;

        public bool WantsAnimationTick =>
            _gameThrottleRemainingMs > 0 || _gameQueue.Count > 0 || _infoRows.Count > 0;

        public Rectangle ScreenBounds
        {
            get
            {
                if (!Visible) return Rectangle.Empty;
                try
                {
                    Point origin = _anchor.PointToScreen(Point.Empty);
                    float vpX, vpY, vpW, vpH;
                    _mapper.CalcViewport(out vpX, out vpY, out vpW, out vpH);
                    float scale = GetScale(vpH);
                    int w = Math.Min(Px(RightHudLayout.PreferredNotchMaxWidthBase, scale), Math.Max(1, (int)vpW));
                    int h = ComputeTotalHeightPx(scale);
                    if (h <= 0) return Rectangle.Empty;
                    int topBase = (int)Math.Ceiling(HudZoneLayout.NotchInfoRowsTop());
                    int x = origin.X + (int)vpX + Math.Max(0, ((int)vpW - w) / 2);
                    int y = origin.Y + (int)vpY + Px(topBase, scale);
                    return new Rectangle(x, y, Math.Max(1, w), h);
                }
                catch { return Rectangle.Empty; }
            }
        }

        public bool TryHitTest(Point screenPt) => false;

        public void OnMouseEvent(MouseEventArgs e, MouseEventKind kind) { }

        public void AddNotice(string category, string text, Color accentColor)
        {
            if (string.Equals(category, "game", StringComparison.Ordinal))
            {
                AddGameNotice(text, accentColor);
                return;
            }
            UpsertRow(category, text, accentColor, false, TransientLifetimeMs);
            FireBounds();
            FireAnimationStateChanged();
            FireRepaint();
        }

        public void SetStatusItem(string id, string label, string subLabel, Color accentColor)
        {
            string text = label ?? "";
            if (!string.IsNullOrEmpty(subLabel)) text += "  " + subLabel;
            UpsertRow(id, text, accentColor, true, 0);
            FireBounds();
            FireAnimationStateChanged();
            FireRepaint();
        }

        public void ClearStatusItem(string id)
        {
            RemoveRow(id);
            FireBounds();
            FireAnimationStateChanged();
            FireRepaint();
        }

        internal void BeginPanelSuspend() { _panelSuspended = true; }

        public void AgeTransientRowsForSuspend(int elapsedMs)
        {
            _panelSuspended = false;
            _gameQueue.Clear();
            _gameThrottleRemainingMs = 0;
            if (_infoRows.Count == 0) return;
            bool removed = false;
            for (int i = _infoRows.Count - 1; i >= 0; i--)
            {
                NotchInfoRow row = _infoRows[i];
                if (row.Persistent) continue;
                if (row.PendingFirstPresentation)
                {
                    row.PendingFirstPresentation = false;
                    row.AgeMs = 0;
                    row.RemainingMs = TransientLifetimeMs;
                    row.PrevText = null;
                    continue;
                }
                if (elapsedMs <= 0) continue;
                row.AgeMs += elapsedMs;
                row.RemainingMs -= elapsedMs;
                if (row.RemainingMs <= 0)
                {
                    _infoRows.RemoveAt(i);
                    removed = true;
                }
            }
            if (!removed) return;
            FireBounds();
            FireAnimationStateChanged();
            FireRepaint();
        }

        public void Tick(int deltaMs)
        {
            int dt = Math.Max(1, deltaMs);
            bool needsPaint = false;
            bool boundsChanged = false;

            if (_gameThrottleRemainingMs > 0)
            {
                _gameThrottleRemainingMs -= dt;
                if (_gameThrottleRemainingMs <= 0)
                {
                    _gameThrottleRemainingMs = 0;
                    DrainGameQueue();
                    needsPaint = true;
                    boundsChanged = true;
                }
            }

            for (int i = _infoRows.Count - 1; i >= 0; i--)
            {
                _infoRows[i].AgeMs += dt;
                if (_infoRows[i].PulseMs > 0)
                {
                    _infoRows[i].PulseMs = Math.Max(0, _infoRows[i].PulseMs - dt);
                    needsPaint = true;
                }
                if (_infoRows[i].PrevText != null)
                {
                    _infoRows[i].TransitionMs += dt;
                    if (_infoRows[i].TransitionMs >= NotchInfoRow.TransitionDuration)
                        _infoRows[i].PrevText = null;
                    needsPaint = true;
                }
                if (!_infoRows[i].Persistent)
                {
                    _infoRows[i].RemainingMs -= dt;
                    if (_infoRows[i].RemainingMs <= 0)
                    {
                        _infoRows.RemoveAt(i);
                        boundsChanged = true;
                    }
                    needsPaint = true;
                }
            }

            _stableRefreshElapsedMs += dt;
            bool stableRefresh = _stableRefreshElapsedMs >= StableRefreshMs;
            if (stableRefresh) _stableRefreshElapsedMs = 0;

            if (boundsChanged) FireBounds();
            else if (needsPaint || (stableRefresh && _infoRows.Count > 0)) FireRepaint();

            FireAnimationStateChanged();
        }

        public void Paint(Graphics g, float dpr, Point hudOrigin)
        {
            if (_infoRows.Count == 0) return;
            Rectangle bounds = ScreenBounds;
            if (bounds.Width <= 0 || bounds.Height <= 0) return;
            int offX = bounds.X - hudOrigin.X;
            int offY = bounds.Y - hudOrigin.Y;
            if (!g.IsVisible(new Rectangle(offX, offY, bounds.Width, bounds.Height))) return;

            float vpX, vpY, vpW, vpH;
            _mapper.CalcViewport(out vpX, out vpY, out vpW, out vpH);
            float scale = GetScale(vpH);
            int w = bounds.Width;
            int rowPadX = Px(6, scale);
            int scaledRowH = Px(RowH, scale);
            int scaledRowGap = Px(RowGap, scale);

            EnsureFonts(scale);

            GraphicsState saved = g.Save();
            try
            {
                g.TranslateTransform(offX, offY);
                g.SetClip(new Rectangle(0, 0, bounds.Width, bounds.Height), CombineMode.Intersect);
                for (int ri = 0; ri < _infoRows.Count; ri++)
                {
                    NotchInfoRow row = _infoRows[ri];
                    Font rowFont = row.IsGame ? _gameInfoFont : _infoFont;
                    int rowY = ri * (scaledRowGap + scaledRowH);
                    if (!g.IsVisible(new Rectangle(0, rowY - 2, w, scaledRowH + 4))) continue;
                    float textY = rowY + Math.Max(0f, (scaledRowH - rowFont.GetHeight(g)) / 2f);

                    float rowAlpha = 1f;
                    if (row.AgeMs < FadeInMs)
                        rowAlpha = (float)row.AgeMs / FadeInMs;
                    if (!row.Persistent && row.RemainingMs < FadeOutMs)
                        rowAlpha = Math.Min(rowAlpha, (float)row.RemainingMs / FadeOutMs);
                    byte ra = (byte)(255 * Math.Max(0f, Math.Min(1f, rowAlpha)));
                    int textPadX = row.Persistent ? rowPadX + Px(10, scale) : rowPadX;
                    int textInnerW = Math.Max(Px(20, scale), w - textPadX - rowPadX);
                    float pulse = row.PulseMs > 0 ? (float)row.PulseMs / 350f : 0f;
                    Color rowBg = row.IsGame
                        ? NativeHudTheme.Blend(Color.FromArgb(226, 16, 17, 19), Color.White, 0.10f * pulse, 226)
                        : Color.FromArgb(row.Persistent ? 230 : 214, 16, 17, 19);
                    float rowA = ra / 255f;
                    Rectangle rowRect = new Rectangle(0, rowY, w, scaledRowH);
                    NativeHudTheme.DrawPlate(g, rowRect, scale, rowBg,
                        row.Persistent || row.IsGame ? NativeHudTheme.AnchorRimMuted : NativeHudTheme.AnchorRimFaint,
                        NativeHudTheme.PlateCorners.TopRight, NativeHudTheme.ButtonChamferBase, rowA);
                    if (row.Persistent)
                    {
                        using (SolidBrush accent = new SolidBrush(Color.FromArgb(ra, row.AccentColor)))
                            g.FillRectangle(accent, Px(1, scale) + 1, rowY + Px(2, scale), Px(3, scale), Math.Max(1, scaledRowH - Px(4, scale)));
                    }

                    GraphicsState rowClip = g.Save();
                    g.SetClip(new Rectangle(textPadX, rowY, textInnerW, scaledRowH), CombineMode.Intersect);
                    SizeF textSize = g.MeasureString(row.Text, rowFont);
                    float textW = textSize.Width;
                    float textX;
                    if (textW <= textInnerW)
                    {
                        textX = row.Persistent ? textPadX : textPadX + (textInnerW - textW) / 2f;
                    }
                    else
                    {
                        float overflow = textW - textInnerW;
                        float scrollCycle = 4000f;
                        float phase = (row.AgeMs % scrollCycle) / scrollCycle;
                        float scrollT = phase < 0.5f ? phase * 2f : (1f - phase) * 2f;
                        scrollT = scrollT * scrollT * (3f - 2f * scrollT);
                        textX = textPadX - overflow * scrollT;
                    }

                    if (row.PrevText != null)
                    {
                        float transT = Math.Max(0f, Math.Min(1f, (float)row.TransitionMs / NotchInfoRow.TransitionDuration));
                        byte oldA = (byte)(ra * (1f - transT));
                        Color oldC = Color.FromArgb(oldA, row.PrevColor.R, row.PrevColor.G, row.PrevColor.B);
                        SizeF oldSize = g.MeasureString(row.PrevText, rowFont);
                        float oldX = (oldSize.Width <= textInnerW)
                            ? (row.Persistent ? textPadX : textPadX + (textInnerW - oldSize.Width) / 2f)
                            : textPadX;
                        using (SolidBrush ob = new SolidBrush(oldC))
                            g.DrawString(row.PrevText, rowFont, ob, oldX, textY);
                        byte newA = (byte)(ra * transT);
                        Color newC = Color.FromArgb(newA, row.AccentColor.R, row.AccentColor.G, row.AccentColor.B);
                        using (SolidBrush nb = new SolidBrush(newC))
                            g.DrawString(row.Text, rowFont, nb, textX, textY);
                    }
                    else
                    {
                        Color rc = Color.FromArgb(ra, row.AccentColor.R, row.AccentColor.G, row.AccentColor.B);
                        using (SolidBrush rb = new SolidBrush(rc))
                            g.DrawString(row.Text, rowFont, rb, textX, textY);
                    }
                    g.Restore(rowClip);
                }
            }
            finally { g.Restore(saved); }
        }

        internal IReadOnlyList<NotchInfoRow> InfoRowsForTest => _infoRows;

        private void AddGameNotice(string text, Color color)
        {
            string safeText = text ?? "";
            for (int i = 0; i < _gameQueue.Count; i++)
            {
                if (_gameQueue[i].Text == safeText) { _gameQueue[i].Count++; return; }
            }
            for (int i = 0; i < _infoRows.Count; i++)
            {
                NotchInfoRow row = _infoRows[i];
                if (row != null && row.IsGame && row.BaseText == safeText)
                {
                    row.Count = Math.Max(1, row.Count) + 1;
                    row.Text = safeText + " x" + row.Count.ToString(System.Globalization.CultureInfo.InvariantCulture);
                    row.AccentColor = color;
                    row.RemainingMs = GameTransientLifetimeMs;
                    row.PulseMs = 350;
                    FireRepaint();
                    return;
                }
            }
            _gameQueue.Add(new GameNoticeQueueItem { Text = safeText, Color = color, Count = 1 });
            DrainGameQueue();
            FireBounds();
            FireAnimationStateChanged();
            FireRepaint();
        }

        private void DrainGameQueue()
        {
            if (_gameThrottleRemainingMs > 0 || _gameQueue.Count == 0) return;
            GameNoticeQueueItem item = _gameQueue[0];
            _gameQueue.RemoveAt(0);
            string display = item.Count > 1
                ? item.Text + " x" + item.Count.ToString(System.Globalization.CultureInfo.InvariantCulture)
                : item.Text;
            _infoRows.Add(new NotchInfoRow
            {
                Category = "game_" + (++_gameNoticeSerial).ToString(System.Globalization.CultureInfo.InvariantCulture),
                Text = display,
                BaseText = item.Text,
                AccentColor = item.Color,
                Persistent = false,
                RemainingMs = GameTransientLifetimeMs,
                AgeMs = 0,
                IsGame = true,
                Count = item.Count
            });
            TrimGameRows();
            if (_gameQueue.Count > 0) _gameThrottleRemainingMs = GameThrottleMs;
        }

        private void TrimGameRows()
        {
            int gameRows = 0;
            for (int i = 0; i < _infoRows.Count; i++)
                if (_infoRows[i].IsGame) gameRows++;
            while (gameRows > MaxGameRows)
            {
                for (int i = 0; i < _infoRows.Count; i++)
                {
                    if (_infoRows[i].IsGame) { _infoRows.RemoveAt(i); gameRows--; break; }
                }
            }
        }

        private void UpsertRow(string category, string text, Color color, bool persistent, int lifetimeMs)
        {
            for (int i = 0; i < _infoRows.Count; i++)
            {
                if (_infoRows[i].Category == category)
                {
                    if (_infoRows[i].Text != text)
                    {
                        _infoRows[i].PrevText = _infoRows[i].Text;
                        _infoRows[i].PrevColor = _infoRows[i].AccentColor;
                        _infoRows[i].TransitionMs = 0;
                    }
                    _infoRows[i].Text = text;
                    _infoRows[i].AccentColor = color;
                    if (!persistent)
                    {
                        _infoRows[i].RemainingMs = lifetimeMs;
                        _infoRows[i].PendingFirstPresentation = _panelSuspended && category == NotchWidget.PanelToastNoticeCategory;
                    }
                    return;
                }
            }
            _infoRows.Add(new NotchInfoRow
            {
                Category = category,
                Text = text,
                AccentColor = color,
                Persistent = persistent,
                RemainingMs = persistent ? 0 : lifetimeMs,
                AgeMs = 0,
                PendingFirstPresentation = _panelSuspended && category == NotchWidget.PanelToastNoticeCategory
            });
            _infoRows.Sort((a, b) =>
            {
                if (a.Persistent && !b.Persistent) return -1;
                if (!a.Persistent && b.Persistent) return 1;
                return 0;
            });
            while (_infoRows.Count > MaxRows)
            {
                bool removed = false;
                for (int i = _infoRows.Count - 1; i >= 0; i--)
                {
                    if (!_infoRows[i].Persistent) { _infoRows.RemoveAt(i); removed = true; break; }
                }
                if (!removed) break;
            }
        }

        private void RemoveRow(string category)
        {
            for (int i = _infoRows.Count - 1; i >= 0; i--)
            {
                if (_infoRows[i].Category == category) { _infoRows.RemoveAt(i); break; }
            }
        }

        private int ComputeTotalHeightPx(float scale)
        {
            if (_infoRows.Count == 0) return 0;
            return _infoRows.Count * Px(RowH, scale) + Math.Max(0, _infoRows.Count - 1) * Px(RowGap, scale);
        }

        private void ReportLayoutBottom()
        {
            if (_infoRows.Count == 0)
            {
                _lastReportedBottom = 0f;
                HudZoneLayout.ReportNotchInfoRowsBottom(0f);
                return;
            }
            float vpX, vpY, vpW, vpH;
            _mapper.CalcViewport(out vpX, out vpY, out vpW, out vpH);
            float scale = GetScale(vpH);
            float topBase = HudZoneLayout.NotchInfoRowsTop();
            float heightBase = ComputeTotalHeightPx(scale) / scale;
            float bottom = topBase + heightBase;
            _lastReportedBottom = bottom;
            HudZoneLayout.ReportNotchInfoRowsBottom(bottom);
        }

        private void FireBounds()
        {
            ReportLayoutBottom();
            BoundsOrVisibilityChanged?.Invoke(this, EventArgs.Empty);
        }

        private void FireBoundsOnly()
        {
            if (_infoRows.Count > 0)
            {
                float prev = _lastReportedBottom;
                ReportLayoutBottom();
                if (Math.Abs(prev - _lastReportedBottom) >= 0.25f)
                    BoundsOrVisibilityChanged?.Invoke(this, EventArgs.Empty);
            }
        }

        private void FireRepaint() => RepaintRequested?.Invoke(this, EventArgs.Empty);
        private void FireAnimationStateChanged() => AnimationStateChanged?.Invoke(this, EventArgs.Empty);

        private void EnsureFonts(float scale)
        {
            if (_gameInfoFont != null && _paintFontScale == scale) return;
            DisposeFonts();
            _infoFont = NativeHudFonts.CreateUiFont(Pxf(11f, scale), FontStyle.Regular, GraphicsUnit.Pixel);
            _gameInfoFont = NativeHudFonts.CreateUiFont(Pxf(12f, scale), FontStyle.Bold, GraphicsUnit.Pixel);
            _paintFontScale = scale;
        }

        private void DisposeFonts()
        {
            _infoFont?.Dispose();
            _gameInfoFont?.Dispose();
            _infoFont = null;
            _gameInfoFont = null;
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
            HudZoneLayout.ReportNotchInfoRowsBottom(0f);
            DisposeFonts();
        }
    }
}
