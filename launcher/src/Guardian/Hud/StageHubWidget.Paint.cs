using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Globalization;
using CF7Launcher.Guardian;
using CF7Launcher.Guardian.Hud.Loot;
using CF7Launcher.Guardian.Hud.PlayerInfo;

namespace CF7Launcher.Guardian.Hud
{
    public sealed partial class StageHubWidget
    {
        private static readonly Color ProtectInk = Color.FromArgb(255, 0xC8, 0xF1, 0xF4);
        private static readonly StringFormat FmtCenterNoWrap = new StringFormat(StringFormat.GenericTypographic)
        {
            Alignment = StringAlignment.Center,
            LineAlignment = StringAlignment.Center,
            FormatFlags = StringFormatFlags.NoWrap,
            Trimming = StringTrimming.EllipsisCharacter
        };
        private static readonly StringFormat FmtNearNoWrap = new StringFormat(StringFormat.GenericTypographic)
        {
            Alignment = StringAlignment.Near,
            LineAlignment = StringAlignment.Center,
            FormatFlags = StringFormatFlags.NoWrap,
            Trimming = StringTrimming.EllipsisCharacter
        };
        private static readonly StringFormat FmtFarNoWrap = new StringFormat(StringFormat.GenericTypographic)
        {
            Alignment = StringAlignment.Far,
            LineAlignment = StringAlignment.Center,
            FormatFlags = StringFormatFlags.NoWrap,
            Trimming = StringTrimming.EllipsisCharacter
        };

        private float _paintFontScale;
        private Font _tagFont;
        private Font _labelFont;
        private Font _stageNameFont;
        private PlayerHudTextCache _stageDigits;
        private Font _smallNumFont;
        private Font _titleFont;
        private Font _buttonFont;
        private Font _keycapFont;
        private Font _detailFont;

        private Bitmap _cachedPlate;
        private (int W, int H, float Scale, int Chamfer, int Corners) _cachedPlateKey;

        public void Paint(Graphics g, float dpr, Point hudOrigin)
        {
            if (!Visible) return;
            Rectangle bounds = ScreenBounds;
            if (bounds.Width <= 0 || bounds.Height <= 0) return;

            int offX = bounds.X - hudOrigin.X;
            int offY = bounds.Y - hudOrigin.Y;
            if (!g.IsVisible(new Rectangle(offX, offY, bounds.Width, bounds.Height))) return;

            float vpX, vpY, vpW, vpH;
            _mapper.CalcViewport(out vpX, out vpY, out vpW, out vpH);
            float scale = GetScale(vpH);
            EnsurePaintFonts(scale);

            GraphicsState saved = g.Save();
            try
            {
                g.TranslateTransform(offX, offY);
                g.SetClip(new Rectangle(0, 0, bounds.Width, bounds.Height), CombineMode.Intersect);
                g.SmoothingMode = SmoothingMode.AntiAlias;

                if (RequestsStageDecision)
                    PaintDecisionHub(g, bounds, scale);
                else if (ShowsCombatBar)
                    PaintCombatHub(g, bounds.Width, bounds.Height, scale);
            }
            finally { g.Restore(saved); }
        }

        // ---- 作战态绘制：22px 主条 + 按需 18px 极细副条 ----

        private void PaintCombatHub(Graphics g, int w, int h, float scale)
        {
            int chamfer = _objective.HasSubRow ? NativeHudTheme.PlateChamferBase : 5;
            DrawCachedHubPlate(g, w, h, scale, chamfer);

            int mainH = Px(CombatMainHeightBase, scale);
            PaintCombatMainRow(g, w, mainH, scale);

            if (_objective.HasSubRow && h > mainH)
            {
                int sepY = mainH;
                using (Pen sep = new Pen(NativeHudTheme.Separator, NativeHudTheme.StrokePx(scale)))
                    g.DrawLine(sep, Px(6, scale), sepY, w - Px(6, scale), sepY);
                PaintCombatSubRow(g, new Rectangle(0, mainH, w, h - mainH), scale);
            }
        }

        private void PaintCombatMainRow(Graphics g, int w, int mainH, float scale)
        {
            StageWaveSnapshot wave = _objective.Wave;
            int padX = Px(6, scale);

            // 1. 左侧模式斜切标签
            ResolveModeTag(wave, out string tagText, out Color tagInk, out Color tagBorder);
            int tagH = Px(14, scale);
            int tagY = Math.Max(2, (mainH - tagH - Px(2, scale)) / 2);
            SizeF tagMeasure = g.MeasureString(tagText, _tagFont, PointF.Empty, FmtNearNoWrap);
            int tagW = Math.Max(Px(28, scale), (int)Math.Ceiling(tagMeasure.Width) + Px(12, scale));
            RectangleF tagRect = NativeHudTheme.DrawSlantTag(
                g, new RectangleF(padX, tagY, tagW, tagH),
                NativeHudTheme.AnchorTagFill, tagBorder);
            using (SolidBrush tb = new SolidBrush(tagInk))
                g.DrawString(tagText, _tagFont, tb, tagRect, FmtCenterNoWrap);

            int leftCursor = padX + tagW + Px(6, scale);
            int rightCursor = w - Px(8, scale);
            int textAreaH = mainH - Px(3, scale);

            // 2. 右侧读数（从右向左排：计数 ← 波次计时）
            if (wave != null)
            {
                // 计数读数：明确写“还差”或“残敌”，消除“击倒 05”歧义
                bool showCounter = wave.EnemyCount > 0 || wave.HasReliableRemainingToKill;
                if (showCounter)
                {
                    string counterLabel = wave.HasReliableRemainingToKill ? "还差" : "残敌";
                    string counterVal = wave.RemainingToKill.ToString("00", CultureInfo.InvariantCulture);
                    rightCursor = DrawRightMetric(g, rightCursor, 0, textAreaH, scale,
                        counterLabel, counterVal, NativeHudTheme.TextSecondary, NativeHudTheme.TextPrimary, false);
                }

                // 波次推进计时（仅在存在波次计时时展示）
                if (wave.HasTimer)
                {
                    if (showCounter)
                    {
                        NativeHudTheme.DrawSlantLine(g, rightCursor - Px(3, scale), Px(4, scale), mainH - Px(5, scale),
                            NativeHudTheme.Separator, NativeHudTheme.StrokePx(scale));
                        rightCursor -= Px(8, scale);
                    }
                    int dur = _objective.EffectiveWaveDurationSeconds;
                    int amberThresh = StageWaveSnapshot.AdvanceAmberThresholdSeconds(dur);
                    Color timerColor = wave.RemainingSeconds <= amberThresh
                        ? NativeHudTheme.AnchorAmber : NativeHudTheme.TextPrimary;
                    string timerLabel = wave.IsPureTimedOrEventWave ? "坚守"
                        : wave.IsFinalWave || wave.TotalWaves == 1 ? "剩余" : "下一波";
                    string timerVal = StageWaveSnapshot.FormatSeconds(wave.RemainingSeconds);
                    rightCursor = DrawRightMetric(g, rightCursor, 0, textAreaH, scale,
                        timerLabel, timerVal, timerColor == NativeHudTheme.TextPrimary ? NativeHudTheme.TextSecondary : timerColor,
                        timerColor, false);
                }
            }

            // 3. 先固定右侧目标，再给图号 / 波号留位。短闪只改变强调色，不盖住位置。
            int midW = Math.Max(0, rightCursor - leftCursor - Px(9, scale));
            if (midW > Px(18, scale))
            {
                if (wave != null && (wave.HasTimer || wave.EnemyCount > 0 || wave.HasReliableRemainingToKill))
                {
                    NativeHudTheme.DrawSlantLine(g, rightCursor - Px(3, scale), Px(4, scale), mainH - Px(5, scale),
                        NativeHudTheme.Separator, NativeHudTheme.StrokePx(scale));
                }
                Rectangle midRect = new Rectangle(leftCursor, 0, midW, textAreaH);
                GraphicsState midClip = g.Save();
                g.SetClip(midRect, CombineMode.Intersect);
                try
                {
                    if (_objective.HasLocation)
                    {
                        PaintLocation(g, midRect, scale, false);
                    }
                    else if (wave != null && (wave.TotalWaves > 1 || wave.SubStageCount > 1))
                    {
                        // 兼容帧没有关名。沿用同一套进度数字，避免切换连接时换字形。
                        PaintProgress(g, midRect, scale, false);
                    }
                    else if (wave == null && _objective.HasSubRow)
                    {
                        using var lb = new SolidBrush(NativeHudTheme.TextSecondary);
                        g.DrawString(_objective.Timers.Count > 0 ? "限时目标" : "关卡目标", _labelFont, lb, midRect, FmtNearNoWrap);
                    }
                    else
                    {
                        NativeHudTheme.DrawHatch(g, new RectangleF(leftCursor, Px(7, scale), Math.Min(midW, Px(64, scale)), Px(6, scale)),
                            Color.FromArgb(64, NativeHudTheme.AnchorRim), scale);
                    }
                }
                finally { g.Restore(midClip); }
            }

            // 4. 条底 2px 分段线（P1 仅标已完成波次；P3 有可靠波内进度时绘制当前段青色填充）
            if (wave != null && wave.TotalWaves > 1)
            {
                int n = Math.Min(wave.TotalWaves, 20);
                int gx = Px(7, scale);
                int gw = Math.Max(1, w - Px(14, scale));
                int gap = Math.Max(1, Px(2, scale));
                float segW = Math.Max(2f, (gw - gap * (n - 1)) / (float)n);
                int gy = mainH - Px(3, scale);
                int segH = Math.Max(2, Px(2, scale));
                int done = Math.Max(0, Math.Min(n, wave.Wave - 1));
                int curIdx = Math.Max(0, Math.Min(n - 1, wave.Wave - 1));
                float? curProg = _objective.CurrentWaveProgress;

                using (SolidBrush doneBrush = new SolidBrush(Color.FromArgb(170, NativeHudTheme.AnchorRim)))
                using (SolidBrush futureBrush = new SolidBrush(Color.FromArgb(30, 255, 255, 255)))
                using (SolidBrush curBrush = new SolidBrush(NativeHudTheme.AnchorCyan))
                {
                    for (int i = 0; i < n; i++)
                    {
                        float sx = gx + i * (segW + gap);
                        g.FillRectangle(i < done ? doneBrush : futureBrush, sx, gy, segW, segH);
                        if (i == curIdx && curProg.HasValue && curProg.Value > 0.01f)
                        {
                            g.FillRectangle(curBrush, sx, gy, Math.Max(2f, segW * curProg.Value), segH);
                        }
                    }
                }
            }
        }

        private (string Room, string Wave, string Status) ProgressFields()
        {
            var location = _objective.Location;
            var wave = _objective.Wave;
            int count = location?.Total ?? wave?.SubStageCount ?? 0;
            int index = location?.Index ?? wave?.SubStageIndex ?? 0;
            string room = count > 1 ? $"{index}/{count}" : "";
            if (wave != null)
                return wave.TotalWaves > 1 ? (room, $"{wave.Wave}/{wave.TotalWaves}", "") : (room, "", "单波");
            string status = location?.State switch
            {
                StageLocationSnapshot.Phase.Enter => "待开波",
                StageLocationSnapshot.Phase.Cleared => "已通过",
                _ => ""
            };
            return (room, "", status);
        }

        internal string LocationProgress()
        {
            if (!_objective.HasLocation) return "";
            var (room, wave, status) = ProgressFields();
            string phase = wave.Length > 0 ? "波" + wave : status;
            return room.Length == 0 ? phase : "图" + room + (phase.Length > 0 ? " · " + phase : "");
        }

        // 此控件用物理像素布局。Aero 字形本身已有斜度，不再叠加 GDI shear。
        // 保留同一位数的宽度，避免计时走到 11 / 10 时带动相邻文字跳动。
        private int DigitWidth(string value, float size) =>
            (int)Math.Ceiling(_stageDigits.Width(value, size, float.MaxValue, double.PositiveInfinity));

        private int ReadoutWidth(string value, float size) => DigitWidth(value.Replace('1', '8'), size);

        private int PaintDigits(Graphics g, string value, int right, float center, float size, Color ink)
        {
            int width = DigitWidth(value, size);
            // 缓存位图按实际像素烘焙，左上角对齐整数，避免非整数缩放下二次插值。
            float top = (float)Math.Round(center - size * 0.65f);
            _stageDigits.Draw(g, value, right - width, top + size, size, 1f, float.MaxValue,
                ink, compactThreshold: double.PositiveInfinity);
            return width;
        }

        private int PaintProgress(Graphics g, Rectangle bounds, float scale, bool header)
        {
            var (room, wave, status) = ProgressFields();
            int cursor = bounds.Right;
            float center = bounds.Top + bounds.Height / 2f;
            bool dense = bounds.Width < Px(178, scale);
            int gap = Px(dense ? 5 : 7, scale);
            Color emphasis = _objective.HasActiveAnnounce || _objective.RoomEnded
                ? NativeHudTheme.AnchorCyan : NativeHudTheme.TextPrimary;
            float size = Pxf(dense ? 10.5f : header ? 11.5f : 12f, scale);
            void Label(string text, Color color)
            {
                int w = (int)Math.Ceiling(g.MeasureString(text, _labelFont, PointF.Empty, FmtNearNoWrap).Width) + Px(1, scale);
                cursor -= w;
                using var ink = new SolidBrush(color);
                g.DrawString(text, _labelFont, ink, new Rectangle(cursor, bounds.Top, w, bounds.Height), FmtNearNoWrap);
            }
            void Pair(string label, string digits, Color color)
            {
                int w = PaintDigits(g, digits, cursor, center, size, color);
                cursor -= w + Px(2, scale);
                Label(label, NativeHudTheme.TextSecondary);
            }

            if (header && _objective.Wave != null)
            {
                string details = BuildCombatHeaderSummary(includeWave: false);
                if (details.Length > 0)
                {
                    Label(details, NativeHudTheme.TextSecondary);
                    cursor -= gap;
                }
            }
            if (wave.Length > 0) Pair("波", wave, emphasis);
            else if (status.Length > 0) Label(status, emphasis);
            if (room.Length > 0)
            {
                if (wave.Length > 0 || status.Length > 0) cursor -= gap;
                Pair("图", room, NativeHudTheme.TextPrimary);
            }
            return cursor;
        }

        private void PaintLocation(Graphics g, Rectangle bounds, float scale, bool header)
        {
            int split = PaintProgress(g, bounds, scale, header);
            int available = split - Px(6, scale) - bounds.X;
            if (available <= 0) return;
            string name = _stageOutcomeState.StageName;
            bool compact = available < Px(106, scale);
            string mode = (compact ? "  " : " · ") + _stageOutcomeState.Difficulty;
            Font nameFont = header || compact ? _tagFont : _stageNameFont;
            float MeasureName(string text) => g.MeasureString(text, nameFont, PointF.Empty, FmtNearNoWrap).Width;
            float modeWidth = Math.Min(g.MeasureString(mode, _labelFont, PointF.Empty, FmtNearNoWrap).Width
                + Px(2, scale), available * 0.50f);
            float nameSpace = available - modeWidth;
            if (MeasureName(name) > nameSpace)
            {
                // 同前缀的关卡常靠“内部 / 外围”或等级区分，按字素保留两端。
                int[] starts = StringInfo.ParseCombiningCharacters(name);
                int lo = 0, hi = starts.Length - 1;
                string best = "…";
                while (lo < hi)
                {
                    int keep = (lo + hi + 1) / 2;
                    string candidate = name[..starts[keep / 2]] + "…" + name[starts[starts.Length - (keep + 1) / 2]..];
                    if (MeasureName(candidate) <= nameSpace) { lo = keep; best = candidate; }
                    else hi = keep - 1;
                }
                name = best;
            }
            float nameWidth = Math.Min(nameSpace, MeasureName(name) + Px(1, scale));
            using (var ink = new SolidBrush(NativeHudTheme.TextPrimary))
                g.DrawString(name, nameFont, ink, new RectangleF(bounds.X, bounds.Y, nameWidth, bounds.Height), FmtNearNoWrap);
            using (var ink = new SolidBrush(NativeHudTheme.TextSecondary))
                g.DrawString(mode, _labelFont, ink, new RectangleF(bounds.X + nameWidth, bounds.Y, modeWidth, bounds.Height), FmtNearNoWrap);
        }

        private void PaintCombatSubRow(Graphics g, Rectangle row, float scale)
        {
            var timers = _objective.GetOrderedTimers();
            var objs = _objective.Objectives;
            int padX = Px(7, scale);
            int curX = row.Left + padX;
            int rightLimit = row.Right - padX;

            // 先按最早到期并列展示活跃失败型计时池（多池横向紧凑展示，不丢弃信息）
            if (timers.Count > 0)
            {
                int slotCount = timers.Count + (objs.Count > 0 ? 1 : 0);
                int availW = Math.Max(1, rightLimit - curX);
                int maxPerTimer = Math.Max(Px(86, scale), availW / Math.Max(1, slotCount));

                for (int i = 0; i < timers.Count; i++)
                {
                    StageTimerPoolEntry t = timers[i];
                    if (i > 0)
                    {
                        NativeHudTheme.DrawSlantLine(g, curX, row.Top + Px(3, scale), row.Bottom - Px(3, scale),
                            NativeHudTheme.Separator, NativeHudTheme.StrokePx(scale));
                        curX += Px(6, scale);
                    }
                    int slotW = (i == timers.Count - 1 && objs.Count == 0)
                        ? Math.Max(1, rightLimit - curX)
                        : Math.Min(maxPerTimer, Math.Max(1, rightLimit - curX));
                    Rectangle slotRect = new Rectangle(curX, row.Top, slotW, row.Height);
                    PaintFailTimerSlot(g, slotRect, t, scale);
                    curX += slotW + Px(4, scale);
                    if (curX >= rightLimit - Px(24, scale)) break;
                }
            }

            // 并行次要目标（短图标 + 标题 + 状态，非保护类不使用 #387 浅青白菱标）
            if (objs.Count > 0 && curX < rightLimit - Px(32, scale))
            {
                if (timers.Count > 0)
                {
                    NativeHudTheme.DrawSlantLine(g, curX, row.Top + Px(3, scale), row.Bottom - Px(3, scale),
                        NativeHudTheme.Separator, NativeHudTheme.StrokePx(scale));
                    curX += Px(6, scale);
                }
                StageSecondaryObjective obj = objs[0];
                Rectangle objRect = new Rectangle(curX, row.Top, Math.Max(1, rightLimit - curX), row.Height);
                PaintSecondaryObjectiveSlot(g, objRect, obj, scale);
            }
        }

        private void PaintFailTimerSlot(Graphics g, Rectangle rect, StageTimerPoolEntry timer, float scale)
        {
            Color ink = timer.IsCritical ? NativeHudTheme.AnchorCoral
                : timer.IsWarning ? NativeHudTheme.AnchorAmber
                : NativeHudTheme.TextPrimary;

            if (timer.IsCritical)
            {
                float breath = ComputeBreathAlpha();
                using (SolidBrush bg = new SolidBrush(Color.FromArgb((int)(255 * breath), NativeHudTheme.AnchorCoral)))
                    g.FillRectangle(bg, rect.X, rect.Y + Px(1, scale), rect.Width, rect.Height - Px(2, scale));
                using (SolidBrush rail = new SolidBrush(NativeHudTheme.AnchorCoral))
                    g.FillRectangle(rail, rect.X, rect.Y + Px(1, scale), Math.Max(2, Px(2, scale)), rect.Height - Px(2, scale));
            }

            string timeStr = StageWaveSnapshot.FormatSeconds(timer.RemainingSeconds);
            float timeSize = Pxf(11f, scale);
            int timeW = ReadoutWidth(timeStr, timeSize) + Px(6, scale);

            int tagH = Px(11, scale);
            int tagW = Px(24, scale);
            int tagX = rect.X + Px(3, scale);
            int tagY = rect.Y + (rect.Height - tagH) / 2;
            Color tagBorder = timer.IsCritical ? NativeHudTheme.AnchorCoral : NativeHudTheme.AnchorAmber;
            RectangleF tagInner = NativeHudTheme.DrawSlantTag(
                g, new RectangleF(tagX, tagY, tagW, tagH), NativeHudTheme.AnchorTagFill, tagBorder);
            using (SolidBrush tb = new SolidBrush(tagBorder))
                g.DrawString("限时", _keycapFont, tb, tagInner, FmtCenterNoWrap);

            int labelX = tagX + tagW + Px(4, scale);
            int labelW = Math.Max(0, rect.Right - timeW - labelX - Px(2, scale));
            if (labelW > Px(12, scale))
            {
                using (SolidBrush lb = new SolidBrush(NativeHudTheme.TextPrimary))
                    g.DrawString(timer.Label, _detailFont, lb,
                        new Rectangle(labelX, rect.Y, labelW, rect.Height - Px(2, scale)), FmtNearNoWrap);
            }

            PaintDigits(g, timeStr, rect.Right - Px(3, scale), rect.Top + rect.Height / 2f - scale, timeSize, ink);

            // 极细 1.5px 剩余比例底轨
            float frac = timer.ObservedMaxSeconds > 0
                ? Math.Max(0f, Math.Min(1f, (float)timer.RemainingSeconds / timer.ObservedMaxSeconds)) : 0f;
            int barX = labelX;
            int barW = Math.Max(4, rect.Right - barX - Px(3, scale));
            int barY = rect.Bottom - Px(3, scale);
            using (SolidBrush track = new SolidBrush(Color.FromArgb(28, 255, 255, 255)))
                g.FillRectangle(track, barX, barY, barW, 1.5f);
            using (SolidBrush fill = new SolidBrush(ink))
                g.FillRectangle(fill, barX, barY, barW * frac, 1.5f);
        }

        private void PaintSecondaryObjectiveSlot(Graphics g, Rectangle rect, StageSecondaryObjective obj, float scale)
        {
            int cy = rect.Y + rect.Height / 2;
            int mx = rect.X + Px(4, scale);
            int r = Px(3, scale);
            Color markerColor = obj.Kind switch
            {
                StageSecondaryObjectiveKind.Protect => ProtectInk,
                StageSecondaryObjectiveKind.Warning => NativeHudTheme.AnchorAmber,
                StageSecondaryObjectiveKind.Failed => NativeHudTheme.AnchorCoral,
                StageSecondaryObjectiveKind.Completed => NativeHudTheme.Success,
                _ => NativeHudTheme.AnchorCyan
            };

            // 保护类沿用浅青白菱标，其他次要目标用方标/警示三角与 #387 正交区分
            using (SolidBrush mb = new SolidBrush(markerColor))
            {
                if (obj.Kind == StageSecondaryObjectiveKind.Protect)
                {
                    Point[] diamond = { new(mx, cy - r), new(mx + r, cy), new(mx, cy + r), new(mx - r, cy) };
                    g.FillPolygon(mb, diamond);
                }
                else if (obj.Kind == StageSecondaryObjectiveKind.Warning || obj.Kind == StageSecondaryObjectiveKind.Failed)
                {
                    Point[] tri = { new(mx, cy - r), new(mx + r, cy + r), new(mx - r, cy + r) };
                    g.FillPolygon(mb, tri);
                }
                else
                {
                    g.FillRectangle(mb, mx - r, cy - r, r * 2, r * 2);
                }
            }

            string text = string.IsNullOrEmpty(obj.StatusText)
                ? obj.Label
                : obj.Label + " · " + obj.StatusText;
            int textX = mx + r + Px(5, scale);
            using (SolidBrush tb = new SolidBrush(markerColor == ProtectInk ? NativeHudTheme.TextPrimary : markerColor))
                g.DrawString(text, _detailFont, tb,
                    new Rectangle(textX, rect.Y, Math.Max(1, rect.Right - textX), rect.Height), FmtNearNoWrap);
        }

        // ---- 决策态绘制（含可选作战标头、按钮、键帽布防条、内嵌 3 行分页） ----

        private void PaintDecisionHub(Graphics g, Rectangle bounds, float scale)
        {
            StageOutcomeState state = _stageOutcomeState;
            if (state == null) return;

            int w = bounds.Width;
            int h = bounds.Height;
            DrawCachedHubPlate(g, w, h, scale, NativeHudTheme.PlateChamferBase);

            int y = 0;
            if (ShowsDecisionCombatHeader)
            {
                int headerH = Px(DecisionHeaderHeightBase, scale);
                PaintDecisionCombatHeader(g, w, headerH, scale);
                y += headerH;
            }

            int bodyH = Px(DecisionBodyHeightBase, scale);
            PaintDecisionBody(g, bounds, y, w, bodyH, scale, state);

            if (HasReturnFooter)
            {
                PaintInlineReturnList(g, bounds, scale);
            }
            else if (!string.IsNullOrEmpty(_sendFailureBanner))
            {
                int bannerY = y + bodyH;
                using (SolidBrush sb = new SolidBrush(NativeHudTheme.AnchorCoral))
                    g.DrawString(_sendFailureBanner, _detailFont, sb,
                        new Rectangle(Px(10, scale), bannerY, w - Px(20, scale), Px(14, scale)), FmtNearNoWrap);
            }
        }

        private void PaintDecisionCombatHeader(Graphics g, int w, int headerH, float scale)
        {
            StageWaveSnapshot wave = _objective.Wave;
            ResolveModeTag(wave, out string tagText, out Color tagInk, out Color tagBorder);
            int padX = Px(8, scale);
            int tagH = Px(11, scale);
            int tagW = Px(32, scale);
            RectangleF tagRect = NativeHudTheme.DrawSlantTag(
                g, new RectangleF(padX, (headerH - tagH) / 2f, tagW, tagH),
                NativeHudTheme.AnchorTagFill, IsCombatFrozen ? NativeHudTheme.AnchorRimFaint : tagBorder);
            using (SolidBrush tb = new SolidBrush(IsCombatFrozen ? NativeHudTheme.TextSecondary : tagInk))
                g.DrawString(tagText, _keycapFont, tb, tagRect, FmtCenterNoWrap);

            int rightX = w - Px(8, scale);
            if (IsCombatFrozen)
            {
                int fzW = Px(40, scale);
                RectangleF fzRect = NativeHudTheme.DrawSlantTag(
                    g, new RectangleF(rightX - fzW, (headerH - tagH) / 2f, fzW, tagH),
                    NativeHudTheme.AnchorTagFill, NativeHudTheme.AnchorRimFaint);
                using (SolidBrush fb = new SolidBrush(NativeHudTheme.TextDisabled))
                    g.DrawString("已冻结", _keycapFont, fb, fzRect, FmtCenterNoWrap);
                rightX -= fzW + Px(6, scale);
            }

            int textX = padX + tagW + Px(6, scale);
            var textBounds = new Rectangle(textX, 0, Math.Max(1, rightX - textX), headerH);
            if (_objective.HasLocation)
                PaintLocation(g, textBounds, scale, true);
            else
                using (SolidBrush sb = new SolidBrush(NativeHudTheme.TextSecondary))
                    g.DrawString(BuildCombatHeaderSummary(), _detailFont, sb, textBounds, FmtNearNoWrap);

            using (Pen sep = new Pen(NativeHudTheme.Separator, NativeHudTheme.StrokePx(scale)))
                g.DrawLine(sep, padX, headerH - 1, w - padX, headerH - 1);
        }

        private string BuildCombatHeaderSummary(bool includeWave = true)
        {
            var parts = new List<string>(3);
            StageWaveSnapshot wave = _objective.Wave;
            if (includeWave && wave != null && wave.TotalWaves > 1)
                parts.Add("波次 " + wave.Wave.ToString("00", CultureInfo.InvariantCulture) + "/" + wave.TotalWaves);
            if (wave != null && wave.HasTimer)
                parts.Add((wave.IsPureTimedOrEventWave ? "坚守 " : IsCombatFrozen || wave.IsFinalWave || wave.TotalWaves == 1 ? "剩余 " : "下一波 ") + StageWaveSnapshot.FormatSeconds(wave.RemainingSeconds));
            var timers = _objective.GetOrderedTimers();
            if (timers.Count > 0)
                parts.Add(timers[0].Label + " " + StageWaveSnapshot.FormatSeconds(timers[0].RemainingSeconds));
            if (wave != null && (wave.EnemyCount > 0 || wave.HasReliableRemainingToKill))
                parts.Add((wave.HasReliableRemainingToKill ? "还差 " : "残敌 ") + wave.RemainingToKill);
            return parts.Count > 0 ? string.Join(" · ", parts) : includeWave ? "作战态势" : "";
        }

        private void PaintDecisionBody(Graphics g, Rectangle bounds, int bodyY, int w, int bodyH, float scale, StageOutcomeState state)
        {
            Color accent = state.HasReturnFailure || state.Life == "dead" || state.Outcome == "failure"
                ? NativeHudTheme.AnchorCoral
                : state.Settlement == "rewards_pending" ? NativeHudTheme.Gold
                : NativeHudTheme.AnchorCyan;

            // 左侧语义图标
            int iconX = Px(12, scale);
            int iconCy = bodyY + Px(14, scale);
            int iconR = Px(4, scale);
            using (SolidBrush ib = new SolidBrush(accent))
            {
                Point[] diamond = { new(iconX, iconCy - iconR), new(iconX + iconR, iconCy), new(iconX, iconCy + iconR), new(iconX - iconR, iconCy) };
                g.FillPolygon(ib, diamond);
            }

            // 计算右侧按钮占用宽度
            int actionsLeftLocal = w - Px(10, scale);
            if (_stageActions.Count > 0)
            {
                Rectangle firstBtn = StageActionScreenRect(bounds, scale, 0);
                actionsLeftLocal = Math.Max(Px(90, scale), firstBtn.Left - bounds.Left - Px(6, scale));
            }

            int textX = iconX + iconR + Px(6, scale);
            int textW = Math.Max(1, actionsLeftLocal - textX);
            string title = StageDecisionTitle(state);
            Color titleColor = state.HasReturnFailure || state.Outcome == "failure"
                ? NativeHudTheme.AnchorCoral
                : state.Settlement == "rewards_pending" ? NativeHudTheme.Gold
                : NativeHudTheme.TextPrimary;
            using (SolidBrush tb = new SolidBrush(titleColor))
                g.DrawString(title, _titleFont, tb, new Rectangle(textX, bodyY + Px(4, scale), textW, Px(18, scale)), FmtNearNoWrap);

            // 副文案：阵亡余额优先绘真实复活币物品图标 + 紧凑数值
            int subY = bodyY + Px(23, scale);
            int subH = Px(16, scale);
            if (HasReturnFooter && !string.IsNullOrEmpty(_sendFailureBanner))
            {
                // 列表已占满 148px 预算，错误与同步回执借用标题下的说明行。
                using var feedback = new SolidBrush(_inflightIntent == null ? NativeHudTheme.AnchorCoral : NativeHudTheme.AnchorAmber);
                g.DrawString(_sendFailureBanner, _detailFont, feedback,
                    new Rectangle(textX, subY, textW, subH), FmtNearNoWrap);
            }
            else if (!state.HasReturnFailure && state.Settlement == "none" && ShouldShowReviveBalance(state))
            {
                int curX = textX;
                LootIconCatalog.LootIconFrames coinFrames;
                Bitmap coinIcon = (_itemIcons != null && _itemIcons.TryGet(ReviveCoinIconName, out coinFrames) && coinFrames != null)
                    ? coinFrames.First
                    : null;
                if (coinIcon != null)
                {
                    int iconSize = Px(14, scale);
                    g.DrawImage(coinIcon, new Rectangle(curX, subY + (subH - iconSize) / 2, iconSize, iconSize));
                    curX += iconSize + Px(3, scale);
                }
                string labelText = coinIcon != null ? "持有 " : "持有复活币 ";
                SizeF lblSz = g.MeasureString(labelText, _detailFont, PointF.Empty, FmtNearNoWrap);
                using (SolidBrush lb = new SolidBrush(NativeHudTheme.TextSecondary))
                    g.DrawString(labelText, _detailFont, lb, new Rectangle(curX, subY, Math.Max(1, actionsLeftLocal - curX), subH), FmtNearNoWrap);
                int valX = curX + (int)Math.Ceiling(lblSz.Width);
                Color coinColor = state.ReviveCoins > 0 ? NativeHudTheme.Gold : NativeHudTheme.AnchorCoral;
                using (SolidBrush cb = new SolidBrush(coinColor))
                    g.DrawString(StageOutcomeState.FormatCompactCount(state.ReviveCoins), _smallNumFont, cb,
                        new Rectangle(valX, subY, Math.Max(1, actionsLeftLocal - valX), subH), FmtNearNoWrap);
            }
            else
            {
                string subText = StageDecisionSubtitle(state);
                using (SolidBrush sb = new SolidBrush(NativeHudTheme.TextSecondary))
                    g.DrawString(subText, _detailFont, sb, new Rectangle(textX, subY, textW, subH), FmtNearNoWrap);
            }

            // 右侧操作按钮
            bool isArmed = !(_armingActive && _armingRemainingMs > 0);
            float armProgress = _armingActive && ArmingDurationMs > 0
                ? 1f - Math.Max(0f, Math.Min(1f, (float)_armingRemainingMs / ArmingDurationMs))
                : 1f;
            // 键帽跟随与键盘钩子相同的可用性，避免对白、菜单或浮层遮住操作时仍提示回车。
            bool hotkeyAvailable = _hotkeySnapshot.Active;

            for (int i = 0; i < _stageActions.Count; i++)
            {
                StageActionSpec action = _stageActions[i];
                Rectangle btnScreen = StageActionScreenRect(bounds, scale, i);
                Rectangle btn = new Rectangle(btnScreen.X - bounds.X, btnScreen.Y - bounds.Y, btnScreen.Width, btnScreen.Height);
                bool hover = action.Enabled && _hover.Kind == HitKind.StageAction && _hover.Index == i;
                bool pressed = action.Enabled && _down.Kind == HitKind.StageAction && _down.Index == i;
                bool showKeycap = action.IsPrimaryHotkey && action.Enabled && hotkeyAvailable;

                NativeHudTheme.DrawButton(g, btn, scale, hover, pressed, false, false);
                if (showKeycap && isArmed)
                {
                    using (GraphicsPath ctaPath = NativeHudTheme.CreatePlatePath(
                        new RectangleF(btn.X + 0.5f, btn.Y + 0.5f, Math.Max(1f, btn.Width - 1f), Math.Max(1f, btn.Height - 1f)),
                        Px(NativeHudTheme.ButtonChamferBase, scale), NativeHudTheme.PlateCorners.TopRight))
                    using (Pen ctaPen = new Pen(Color.FromArgb(190, NativeHudTheme.AnchorCyan), NativeHudTheme.StrokePx(scale)))
                        g.DrawPath(ctaPen, ctaPath);
                }

                Rectangle labelRect = btn;
                if (showKeycap)
                {
                    int kw = Px(28, scale);
                    int kh = Px(12, scale);
                    int kx = btn.Left + Px(6, scale);
                    int ky = btn.Top + (btn.Height - kh) / 2;
                    Color capFill = isArmed ? Color.FromArgb(44, NativeHudTheme.AnchorCyan) : NativeHudTheme.AnchorTagFill;
                    Color capBorder = isArmed ? NativeHudTheme.AnchorCyan : NativeHudTheme.AnchorRimMuted;
                    Color capInk = isArmed ? NativeHudTheme.AnchorCyan : NativeHudTheme.TextSecondary;
                    RectangleF capInner = NativeHudTheme.DrawSlantTag(g, new RectangleF(kx, ky, kw, kh), capFill, capBorder, isArmed ? 1f : 0.55f);
                    using (SolidBrush kb = new SolidBrush(capInk))
                        g.DrawString("Enter", _keycapFont, kb, capInner, FmtCenterNoWrap);
                    labelRect = new Rectangle(kx + kw + Px(2, scale), btn.Top, Math.Max(1, btn.Right - kx - kw - Px(5, scale)), btn.Height);

                    // 700ms 布防期间的底部进度提示（static 动效档静止呈现灰轨但不缩短 700ms！）
                    if (!isArmed)
                    {
                        int barPad = Px(4, scale);
                        int barW = Math.Max(1, btn.Width - barPad * 2);
                        int barH = Math.Max(2, Px(2, scale));
                        int barY = btn.Bottom - barH - Px(2, scale);
                        using (SolidBrush track = new SolidBrush(Color.FromArgb(40, NativeHudTheme.AnchorRim)))
                            g.FillRectangle(track, btn.Left + barPad, barY, barW, barH);
                        if (CurrentMotionMode != "static")
                        {
                            using (SolidBrush fill = new SolidBrush(NativeHudTheme.AnchorCyan))
                                g.FillRectangle(fill, btn.Left + barPad, barY, Math.Max(1, (int)(barW * armProgress)), barH);
                        }
                    }
                }

                Color btnTextColor = !action.Enabled
                    ? NativeHudTheme.TextDisabled
                    : (showKeycap && !isArmed ? NativeHudTheme.TextSecondary : NativeHudTheme.TextPrimary);
                using (SolidBrush bt = new SolidBrush(btnTextColor))
                    g.DrawString(action.Label, _buttonFont, bt, labelRect, FmtCenterNoWrap);
            }
        }

        private void PaintInlineReturnList(Graphics g, Rectangle bounds, float scale)
        {
            var choices = _stageOutcomeState.ReturnOptions?.Choices;
            int rowCount = CurrentInlineReturnPageRowCount();
            bool ready = InlineReturnReady && !IsActionLockedByInflight(_stageOutcomeState);

            for (int i = 0; i < rowCount; i++)
            {
                int idx = _returnPage * ReturnPageSize + i;
                var choice = choices[idx];
                Rectangle rowScreen = InlineReturnRowScreenRect(bounds, scale, i);
                Rectangle row = new Rectangle(rowScreen.X - bounds.X, rowScreen.Y - bounds.Y, rowScreen.Width, rowScreen.Height);
                bool hover = ready && _hover.Kind == HitKind.ReturnOption && _hover.Index == idx;
                bool pressed = ready && _down.Kind == HitKind.ReturnOption && _down.Index == idx;
                using (SolidBrush bb = new SolidBrush(Color.FromArgb(14, 255, 255, 255))) g.FillRectangle(bb, row);
                using (Pen rp = new Pen(NativeHudTheme.AnchorRimFaint, 1f)) g.DrawRectangle(rp, row.X, row.Y, Math.Max(0, row.Width - 1), Math.Max(0, row.Height - 1));

                // 头像跟随行高缩放。
                int avatarSize = Math.Min(row.Height - Px(4, scale), Px(18, scale));
                Rectangle avatarRect = new Rectangle(row.X + Px(6, scale), row.Y + (row.Height - avatarSize) / 2, avatarSize, avatarSize);
                Bitmap portrait = GetReturnPortrait(choice.NpcName);
                if (portrait != null)
                {
                    g.DrawImage(portrait, avatarRect);
                }
                else
                {
                    using (SolidBrush pb = new SolidBrush(NativeHudTheme.ButtonFill)) g.FillRectangle(pb, avatarRect);
                    using (SolidBrush tb = new SolidBrush(NativeHudTheme.TextSecondary))
                        g.DrawString(string.IsNullOrEmpty(choice.NpcName) ? "?" : choice.NpcName.Substring(0, 1),
                            _keycapFont, tb, avatarRect, FmtCenterNoWrap);
                }

                int textX = avatarRect.Right + Px(6, scale);
                Rectangle actionScreen = InlineReturnActionScreenRect(bounds, scale, i);
                Rectangle action = new Rectangle(actionScreen.X - bounds.X, actionScreen.Y - bounds.Y,
                    actionScreen.Width, actionScreen.Height);
                int gap = Px(4, scale);
                int textWidth = Math.Max(1, action.Left - gap - textX);
                int taskW = Math.Max(1, textWidth * 2 / 5);
                int npcW = Math.Min(Px(52, scale), Math.Max(1, textWidth / 4));
                int locW = Math.Max(1, textWidth - taskW - npcW - gap * 2);
                using (SolidBrush tBrush = new SolidBrush(ready ? NativeHudTheme.TextPrimary : NativeHudTheme.TextDisabled))
                    g.DrawString(choice.TaskName, _detailFont, tBrush,
                        new Rectangle(textX, row.Y, taskW, row.Height), FmtNearNoWrap);
                using (SolidBrush lBrush = new SolidBrush(ready ? NativeHudTheme.TextSecondary : NativeHudTheme.TextDisabled))
                {
                    // 地点和交付人分别保留空间，长地点省略时不能一并吞掉 NPC。
                    g.DrawString(choice.LocationName, _keycapFont, lBrush,
                        new Rectangle(textX + taskW + gap, row.Y, locW, row.Height), FmtNearNoWrap);
                    g.DrawString(choice.NpcName, _keycapFont, lBrush,
                        new Rectangle(action.Left - gap - npcW, row.Y, npcW, row.Height), FmtFarNoWrap);
                }
                NativeHudTheme.DrawButton(g, action, scale, hover, pressed, false, false);
                using (SolidBrush actionBrush = new SolidBrush(ready ? NativeHudTheme.TextPrimary : NativeHudTheme.TextDisabled))
                    g.DrawString(action.Width >= Px(54, scale) ? "前往交付" : "前往",
                        _detailFont, actionBrush, action, FmtCenterNoWrap);
            }

            // 底栏：上一页 | 刷新交付 (页码) | 下一页
            Rectangle footerScreen = InlineReturnFooterScreenRect(bounds, scale);
            Rectangle footer = new Rectangle(footerScreen.X - bounds.X, footerScreen.Y - bounds.Y, footerScreen.Width, footerScreen.Height);
            int third = Math.Max(1, footer.Width / 3);
            bool hasPrev = _returnPage > 0;
            bool hasNext = _returnPage + 1 < TotalInlineReturnPages();
            int totalPages = TotalInlineReturnPages();
            bool footerEnabled = ReturnFooterEnabled;

            using (SolidBrush actBrush = new SolidBrush(footerEnabled ? NativeHudTheme.TextSecondary : NativeHudTheme.TextDisabled))
            using (SolidBrush hiBrush = new SolidBrush(NativeHudTheme.AnchorCyan))
            {
                if (hasPrev)
                    g.DrawString("◂ 上一页", _keycapFont, _hover.Kind == HitKind.ReturnPagePrev ? hiBrush : actBrush,
                        new Rectangle(footer.Left, footer.Top, third, footer.Height), FmtCenterNoWrap);
                string midText = _stageOutcomeState.ReturnOptions == null ? "选择交付"
                    : _stageOutcomeState.ReturnOptions.Status == "confirming" ? "正在确认…"
                    : totalPages > 1 ? "刷新交付  " + (_returnPage + 1) + "/" + totalPages : "刷新交付";
                g.DrawString(midText, _keycapFont,
                    _hover.Kind == HitKind.ReturnRefresh || _hover.Kind == HitKind.ReturnLegacySelection ? hiBrush : actBrush,
                    new Rectangle(footer.Left + third, footer.Top, third, footer.Height), FmtCenterNoWrap);
                if (hasNext)
                    g.DrawString("下一页 ▸", _keycapFont, _hover.Kind == HitKind.ReturnPageNext ? hiBrush : actBrush,
                        new Rectangle(footer.Left + third * 2, footer.Top, footer.Width - third * 2, footer.Height), FmtCenterNoWrap);
            }
        }

        // ---- 绘制辅助 ----

        private int DrawRightMetric(Graphics g, int rightEdge, int top, int height, float scale,
            string label, string value, Color labelColor, Color valueColor, bool criticalBg)
        {
            float numberSize = Pxf(13f, scale);
            SizeF lblSz = g.MeasureString(label, _labelFont, PointF.Empty, FmtFarNoWrap);
            int valW = ReadoutWidth(value, numberSize) + Px(1, scale);
            int lblW = (int)Math.Ceiling(lblSz.Width) + Px(2, scale);
            int totalW = lblW + Px(2, scale) + valW;
            int left = rightEdge - totalW;

            if (criticalBg)
            {
                float breath = ComputeBreathAlpha();
                using (SolidBrush bg = new SolidBrush(Color.FromArgb((int)(255 * breath), NativeHudTheme.AnchorCoral)))
                    g.FillRectangle(bg, left - Px(3, scale), top + Px(2, scale), totalW + Px(6, scale), height - Px(3, scale));
            }

            using (SolidBrush lb = new SolidBrush(labelColor))
                g.DrawString(label, _labelFont, lb, new Rectangle(left, top, lblW, height), FmtFarNoWrap);
            PaintDigits(g, value, rightEdge, top + height / 2f, numberSize, valueColor);
            return left - Px(4, scale);
        }

        private float ComputeBreathAlpha()
        {
            string motion = CurrentMotionMode;
            if (motion == "static") return 0.28f;
            int cycle = motion == "reduced" ? BreathReducedCycleMs : BreathCycleMs;
            double phase = (_breathElapsedMs % Math.Max(1, cycle)) / (double)Math.Max(1, cycle);
            double wave = 0.5 - 0.5 * Math.Cos(phase * Math.PI * 2.0);
            return (float)(0.10 + 0.30 * wave);
        }

        private void ResolveModeTag(StageWaveSnapshot wave, out string text, out Color ink, out Color border)
        {
            if (wave == null)
            {
                text = _objective.Timers.Count > 0 ? "限时" : _objective.HasLocation ? "关卡" : "目标";
                if (_objective.HasLocation)
                {
                    ink = NativeHudTheme.AnchorCyan;
                    border = NativeHudTheme.AnchorRimMuted;
                    return;
                }
                ink = NativeHudTheme.AnchorAmber;
                border = NativeHudTheme.AnchorAmber;
                return;
            }
            if (wave.IsFinalWave)
            {
                text = "最终波";
                ink = NativeHudTheme.AnchorAmber;
                border = NativeHudTheme.AnchorAmber;
                return;
            }
            if (wave.IsPureTimedOrEventWave)
            {
                text = wave.HasTimer ? "坚守" : "事件";
                ink = NativeHudTheme.AnchorCyan;
                border = NativeHudTheme.AnchorRimMuted;
                return;
            }
            if (wave.HasTimer)
            {
                text = "推进";
                ink = NativeHudTheme.TextPrimary;
                border = NativeHudTheme.AnchorRimMuted;
                return;
            }
            text = "歼灭";
            ink = NativeHudTheme.TextPrimary;
            border = NativeHudTheme.AnchorRimMuted;
        }

        private void DrawCachedHubPlate(Graphics g, int w, int h, float scale, int chamferBase)
        {
            const NativeHudTheme.PlateCorners corners = NativeHudTheme.PlateCorners.BottomLeft | NativeHudTheme.PlateCorners.BottomRight;
            var key = (w, h, scale, chamferBase, (int)corners);
            if ((long)w * h * 4 <= 1024 * 1024)
            {
                if (_cachedPlate == null || _cachedPlateKey != key)
                {
                    _cachedPlate?.Dispose();
                    _cachedPlate = new Bitmap(Math.Max(1, w), Math.Max(1, h), System.Drawing.Imaging.PixelFormat.Format32bppPArgb);
                    using (Graphics lg = Graphics.FromImage(_cachedPlate))
                    {
                        lg.SmoothingMode = SmoothingMode.AntiAlias;
                        NativeHudTheme.DrawPlate(lg, new Rectangle(0, 0, w, h), scale,
                            NativeHudTheme.PanelFill, NativeHudTheme.AnchorRim, corners, chamferBase);
                    }
                    _cachedPlateKey = key;
                }
                g.DrawImageUnscaled(_cachedPlate, 0, 0);
            }
            else
            {
                NativeHudTheme.DrawPlate(g, new Rectangle(0, 0, w, h), scale,
                    NativeHudTheme.PanelFill, NativeHudTheme.AnchorRim, corners, chamferBase);
            }
        }

        private void EnsurePaintFonts(float scale)
        {
            if (_stageNameFont != null && Math.Abs(_paintFontScale - scale) < 0.001f) return;
            DisposeFonts();
            _stageDigits ??= new PlayerHudTextCache();
            _tagFont = NativeHudFonts.CreateUiFont(Pxf(9.5f, scale), FontStyle.Bold, GraphicsUnit.Pixel);
            _labelFont = NativeHudFonts.CreateUiFont(Pxf(10f, scale), FontStyle.Regular, GraphicsUnit.Pixel);
            _stageNameFont = NativeHudFonts.CreateUiFont(Pxf(11f, scale), FontStyle.Bold, GraphicsUnit.Pixel);
            _smallNumFont = NativeHudFonts.CreateRoleFont("native.hud.mono", Pxf(11f, scale), FontStyle.Bold, GraphicsUnit.Pixel);
            _titleFont = NativeHudFonts.CreateUiFont(Pxf(11.5f, scale), FontStyle.Bold, GraphicsUnit.Pixel);
            _buttonFont = NativeHudFonts.CreateUiFont(Pxf(11f, scale), FontStyle.Bold, GraphicsUnit.Pixel);
            _keycapFont = NativeHudFonts.CreateUiFont(Pxf(8.5f, scale), FontStyle.Bold, GraphicsUnit.Pixel);
            _detailFont = NativeHudFonts.CreateUiFont(Pxf(9.5f, scale), FontStyle.Regular, GraphicsUnit.Pixel);
            _paintFontScale = scale;
        }

        private void DisposeFonts()
        {
            _tagFont?.Dispose(); _labelFont?.Dispose(); _stageNameFont?.Dispose(); _smallNumFont?.Dispose();
            _titleFont?.Dispose(); _buttonFont?.Dispose(); _keycapFont?.Dispose(); _detailFont?.Dispose();
            _tagFont = _labelFont = _stageNameFont = _smallNumFont = _titleFont = _buttonFont = _keycapFont = _detailFont = null;
        }

        private void DisposePaintResources()
        {
            _cachedPlate?.Dispose();
            _cachedPlate = null;
            _stageDigits?.Dispose();
            _stageDigits = null;
            DisposeFonts();
        }
    }
}
