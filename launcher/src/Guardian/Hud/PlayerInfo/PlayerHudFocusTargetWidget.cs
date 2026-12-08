#nullable enable
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Globalization;
using System.Linq;
using System.Windows.Forms;
using CF7Launcher.Guardian.Hud.Loot;
using CF7Launcher.Guardian.Hud.UnitLife;

namespace CF7Launcher.Guardian.Hud.PlayerInfo;

/// <summary>Multi-target strip (protect / boss / combat) in the Buff surface with portraits, clock-driven damage trail &amp; heal preview, chamfered/slanted geometry, and Aero numerals.</summary>
internal sealed partial class PlayerHudFocusTargetWidget : PlayerHudWidgetBase, INativeHudPointerSnapshot
{
    private const float ColumnWidth = 294f;
    internal const float RowHeight = 34f;
    internal const float RowGap = 2f;
    internal const float FactionGap = 6f;
    internal const int ComboPulseDurationMs = 150;

    internal const float HpReadoutMaxWidth = 92f;
    internal const double ExactHpCompactThreshold = 1_000_000;

    private sealed class TargetVisualState
    {
        internal FocusLifeState Life;
        internal int LastHits;
        internal int ComboPulseAgeMs = ComboPulseDurationMs;
        internal string? RawName;
        internal string SanitizedName = "";
        internal string? MeasuredName;
        internal float MeasuredScale, NameWidth;
        internal int MeasuredHitDigits = -1;
        internal float HitWidth, HitScale;

        internal TargetVisualState(PlayerHudFocusTarget target)
        {
            var health = new UnitHealth(target.Hp, target.HpMax);
            Life = new FocusLifeState(health);
            Life.Apply(health, target.ShieldRatio, target.PoiseRatio, target.HasPoise,
                target.Rigid, target.Airborne, target.Down, target.Darkened,
                target.HitSeq, staticFeedback: true);
        }

        internal string GetSanitizedName(string raw)
        {
            if (ReferenceEquals(RawName, raw) || string.Equals(RawName, raw, StringComparison.Ordinal))
                return SanitizedName;
            RawName = raw;
            SanitizedName = raw.IndexOf('\r') >= 0 || raw.IndexOf('\n') >= 0
                ? raw.Replace('\r', ' ').Replace('\n', ' ')
                : raw;
            return SanitizedName;
        }

        internal float ComboPulse => ComboPulseAgeMs >= ComboPulseDurationMs
            ? 0f
            : Math.Clamp(1f - ComboPulseAgeMs / (float)ComboPulseDurationMs, 0f, 1f);

        internal bool HasActiveTransition => Life.HasActiveTransition || ComboPulseAgeMs < ComboPulseDurationMs;
    }

    private readonly Font _font = NativeHudFonts.CreateUiFont(11, FontStyle.Bold, GraphicsUnit.Pixel);
    private readonly Font _badgeFont = NativeHudFonts.CreateRoleFont("native.player-info.body", 9.5f, FontStyle.Bold, GraphicsUnit.Pixel);
    private readonly Font _initialFont = NativeHudFonts.CreateRoleFont("native.player-info.body", 11f, FontStyle.Bold, GraphicsUnit.Pixel);
    private readonly PlayerHudTextCache _numbers = new();
    private readonly PlayerHudPortraitCache _portraits = new();
    // Only three fixed logical plaques enter this table (wide primary, wide secondary, compact strip).
    private readonly Dictionary<(RectangleF, int, int, int),LinearGradientBrush> _plateFills = new();
    private readonly Control _anchor;
    private readonly LootIconCatalog? _icons;
    private IDollBakeSink? _dollBake;
    private readonly Dictionary<long, TargetVisualState> _states = new();
    private readonly HashSet<long> _activeIds = new();
    private readonly HashSet<string> _requestedDolls = new(StringComparer.Ordinal);
    private readonly List<Rectangle> _damageScratch = new(16);
    private readonly PointF[] _chipPoly = new PointF[4];
    private PlayerHudFocusTarget[]? _lastRawTargets;
    private PlayerHudFocusTarget[] _lastOrderedTargets = Array.Empty<PlayerHudFocusTarget>();
    private PlayerHudFocusTarget[] _lastTargets = Array.Empty<PlayerHudFocusTarget>();
    private RectangleF _lastLayout;
    private bool _lastSuppressed;
    private long _epoch;
    private string? _hoverKey;
    private long _hoverId = -1;
    private readonly Font _denseFont = NativeHudFonts.CreateUiFont(8, FontStyle.Bold, GraphicsUnit.Pixel);
    private readonly Font _shortFont = NativeHudFonts.CreateUiFont(9, FontStyle.Bold, GraphicsUnit.Pixel);
    private readonly StringFormat _label = new(StringFormat.GenericTypographic) { FormatFlags = StringFormatFlags.NoWrap, Trimming = StringTrimming.EllipsisCharacter };
    private readonly StringFormat _center = new(StringFormat.GenericTypographic) { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center, FormatFlags = StringFormatFlags.NoWrap };
    private int AllyCount => Snapshot?.Allies?.Rows.Length ?? 0;

    protected override PlayerHudGroups ConsumedGroups =>
        PlayerHudGroups.Focus | PlayerHudGroups.Allies | PlayerHudGroups.Vitals;
    protected override bool HasContent => Snapshot is { TargetList.Length: > 0 };
    protected override RectangleF LogicalBounds =>
        BoundsForTargets(GetOrderedTargets(Snapshot?.TargetList ?? Array.Empty<PlayerHudFocusTarget>()));
    internal double TrailRatio => Snapshot?.FocusTarget is { } t && _states.TryGetValue(t.Id, out var st) ? st.Life.TrailRatio : 0;
    internal bool IsCritical => Snapshot?.FocusTarget is { } t && Band(t) == 2;
    internal double GetTrailRatio(long id) => _states.TryGetValue(id, out var st) ? st.Life.TrailRatio : 0;
    internal bool IsTargetCritical(long id) => Snapshot?.TargetList.FirstOrDefault(t => t.Id == id) is { } t && Band(t) == 2;
    internal float GetHealAlpha(long id) => _states.TryGetValue(id, out var st) ? st.Life.GainAlpha : 0f;
    internal float GetComboPulse(long id) => _states.TryGetValue(id, out var st) ? st.ComboPulse : 0f;

    public override bool WantsAnimationTick
    {
        get
        {
            if (!Visible || PlayerHudMotionSettings.StaticFeedback || Snapshot is not { Vitals.Paused: false })
                return false;
            foreach (var state in _states.Values)
                if (state.HasActiveTransition)
                    return true;
            return false;
        }
    }

    // Single-faction fallback bounds (kept for count-only layout contracts & tests).
    // Mixed-faction queues use faction-partitioned layout: Protect block pinned at y=0 (1 wide + pure protect
    // compact strip), a 6px faction break, then Hostile block (1 wide + pure hostile compact strip).
    private static bool Dense(int count, int allies) => count > 2;
    internal static RectangleF BoundsForBuffCount(int buffCount, int targetCount = 1) => BoundsForBuffCount(buffCount, targetCount, 0);
    internal static RectangleF BoundsForBuffCount(int buffCount, int targetCount, int allyCount) =>
        new(6, 0, ColumnWidth, targetCount <= 1 ? 36 : targetCount == 2 ? 72 : 97);

    internal static RectangleF RowBounds(int buffCount, int index, int targetCount) => RowBounds(buffCount, index, targetCount, 0);
    internal static RectangleF RowBounds(int buffCount, int index, int targetCount, int allyCount)
    {
        if (index == 0) return new(6, 0, ColumnWidth, 36);
        if (index == 1) return new(6, 38, ColumnWidth, 34);
        float width = (ColumnWidth - 4) / Math.Max(1, targetCount - 2);
        return new(8 + (index - 2) * width, 74, width, 23);
    }

    private static (int ProtectCount, int HostileCount) CountFactions(PlayerHudFocusTarget[] ordered)
    {
        int p = 0;
        for (int i = 0; i < ordered.Length; i++)
            if (ordered[i].Role == "protect") p++;
        return (p, ordered.Length - p);
    }

    internal static RectangleF BoundsForTargets(PlayerHudFocusTarget[]? ordered)
    {
        if (ordered == null || ordered.Length == 0) return new(6, 0, ColumnWidth, 36);
        var (p, h) = CountFactions(ordered);
        if (p == 0 || h == 0)
            return BoundsForBuffCount(0, ordered.Length, 0);
        float protectBottom = p == 1 ? 36f : 61f;
        float hostileTop = protectBottom + FactionGap;
        float totalBottom = hostileTop + (h == 1 ? 34f : 59f);
        return new(6, 0, ColumnWidth, totalBottom);
    }

    internal static RectangleF RowBoundsFor(PlayerHudFocusTarget[] ordered, int index)
    {
        var (p, h) = CountFactions(ordered);
        if (p == 0 || h == 0)
            return RowBounds(0, index, ordered.Length, 0);

        // Protect block: index 0 wide (0..36); indices 1..p-1 pure protect compact strip (38..61).
        if (index < p)
        {
            if (index == 0) return new(6, 0, ColumnWidth, 36);
            float width = (ColumnWidth - 4) / Math.Max(1, p - 1);
            return new(8 + (index - 1) * width, 38, width, 23);
        }

        // Hostile block: after FactionGap; first hostile wide (34px); remaining pure hostile compact strip (23px).
        float protectBottom = p == 1 ? 36f : 61f;
        float hostileTop = protectBottom + FactionGap;
        int hi = index - p;
        if (hi == 0) return new(6, hostileTop, ColumnWidth, 34);
        float hWidth = (ColumnWidth - 4) / Math.Max(1, h - 1);
        return new(8 + (hi - 1) * hWidth, hostileTop + 36f, hWidth, 23);
    }

    // Partition targets into contiguous Protect block followed by contiguous Hostile block without mutating wire order:
    // - Protect priority: Critical (<30%) > Warn (30-60%) > Calm (>60%); within Critical/Warn, lower 5%-bucket HP first
    //   to surface dying allies without frame-to-frame jitter; within Calm, preserve wire order.
    // - Hostile priority: Boss > Combat, preserving wire order within each tier.
    internal static PlayerHudFocusTarget[] OrderForDisplay(PlayerHudFocusTarget[] raw)
    {
        if (raw.Length <= 1) return raw;
        var indices = new int[raw.Length];
        for (int i = 0; i < raw.Length; i++) indices[i] = i;

        static int ProtectHpBucket(PlayerHudFocusTarget t, int band)
        {
            if (band == 0 || t.HpMax <= 0) return 0;
            double ratio = Math.Clamp(t.Hp / t.HpMax, 0, 1);
            return (int)Math.Floor(ratio * 20.0);
        }

        Array.Sort(indices, (a, b) =>
        {
            var ta = raw[a];
            var tb = raw[b];
            bool pa = ta.Role == "protect";
            bool pb = tb.Role == "protect";
            if (pa != pb) return pa ? -1 : 1;
            if (pa)
            {
                int ba = Band(ta), bb = Band(tb);
                if (ba != bb) return bb.CompareTo(ba);
                int hb = ProtectHpBucket(ta, ba).CompareTo(ProtectHpBucket(tb, bb));
                if (hb != 0) return hb;
                return a.CompareTo(b);
            }
            bool bossA = ta.Role == "boss";
            bool bossB = tb.Role == "boss";
            if (bossA != bossB) return bossA ? -1 : 1;
            return a.CompareTo(b);
        });

        bool unchanged = true;
        for (int i = 0; i < indices.Length; i++)
            if (indices[i] != i) { unchanged = false; break; }
        if (unchanged) return raw;

        var ordered = new PlayerHudFocusTarget[raw.Length];
        for (int i = 0; i < indices.Length; i++) ordered[i] = raw[indices[i]];
        return ordered;
    }

    internal PlayerHudFocusTargetWidget(Control anchor, PlayerHudController controller,
        LootIconCatalog? icons = null, IDollBakeSink? dollBake = null) : base(anchor, controller)
    {
        _anchor = anchor;
        _icons = icons;
        _dollBake = dollBake;
        OnStateChanged();
    }

    internal void SetPortraitBakeSink(IDollBakeSink? dollBake)
    {
        _dollBake = dollBake;
        RequestPendingDollPortraits(Snapshot?.TargetList);
    }

    internal void NotifyPortraitReady(string key)
    {
        if (string.IsNullOrEmpty(key) || _anchor.IsDisposed) return;
        if (_anchor.InvokeRequired)
        {
            try { _anchor.BeginInvoke(new Action(() => NotifyPortraitReady(key))); }
            catch (ObjectDisposedException) { }
            return;
        }
        _icons?.InvalidateDoll(key);
        _requestedDolls.Remove(key);
        if (ContainsPortrait(Snapshot?.TargetList, key)) Repaint();
    }

    private static bool ContainsPortrait(PlayerHudFocusTarget[]? targets, string key)
    {
        if (targets == null) return false;
        foreach (var target in targets)
            if (target.PortraitKey == key) return true;
        return false;
    }

    private void RequestPendingDollPortraits(PlayerHudFocusTarget[]? targets)
    {
        if (_dollBake == null || targets == null) return;
        foreach (var target in targets)
        {
            if (target.Doll == null || string.IsNullOrEmpty(target.PortraitKey)) continue;
            if (!_requestedDolls.Add(target.PortraitKey)) continue;
            try { _dollBake.EnsurePortrait(target.Doll, target.PortraitKey); }
            catch { }
        }
    }

    private static int DigitCount(int n)
    {
        if (n < 10) return 1;
        if (n < 100) return 2;
        if (n < 1000) return 3;
        if (n < 10000) return 4;
        if (n < 100000) return 5;
        return 6;
    }

    private static bool TargetsEqual(PlayerHudFocusTarget[] a, PlayerHudFocusTarget[] b)
    {
        if (ReferenceEquals(a, b)) return true;
        if (a.Length != b.Length) return false;
        for (int i = 0; i < a.Length; i++)
            if (!Equals(a[i], b[i])) return false;
        return true;
    }

    private PlayerHudFocusTarget[] GetOrderedTargets(PlayerHudFocusTarget[] raw)
    {
        if (ReferenceEquals(raw, _lastRawTargets)) return _lastOrderedTargets;
        _lastRawTargets = raw;
        _lastOrderedTargets = OrderForDisplay(raw);
        return _lastOrderedTargets;
    }

    protected override void OnStateChanged()
    {
        var s = Snapshot;
        bool epochChanged = (s?.Epoch ?? 0) != _epoch;
        if (epochChanged)
        {
            _epoch = s?.Epoch ?? 0;
            _states.Clear();
            _requestedDolls.Clear();
            _lastRawTargets = null;
            CancelHover();
        }
        var raw = s?.TargetList ?? Array.Empty<PlayerHudFocusTarget>();
        var targets = GetOrderedTargets(raw);
        bool targetsChanged = epochChanged || !TargetsEqual(targets, _lastTargets);
        bool stableRows = !epochChanged && targets.Length == _lastTargets.Length;
        int changedHealth = 0, changedBars = 0, changedHits = 0, wholeRows = 0;
        if (_hoverId >= 0)
        {
            bool hoverFound = false;
            if (s != null)
            {
                for (int i = 0; i < targets.Length; i++)
                    if (targets[i].Id == _hoverId) { hoverFound = true; break; }
            }
            if (!hoverFound) CancelHover();
        }

        if (targets.Length == 0)
        {
            _states.Clear();
            _requestedDolls.Clear();
        }
        else if (targetsChanged)
        {
            _activeIds.Clear();
            for (int i = 0; i < targets.Length; i++)
            {
                var target = targets[i];
                bool compact = Secondary(RowBoundsFor(targets, i));
                _activeIds.Add(target.Id);
                var health = new UnitHealth(target.Hp, target.HpMax);
                if (!_states.TryGetValue(target.Id, out var st))
                {
                    stableRows = false;
                    st = new TargetVisualState(target);
                    _states.Add(target.Id, st);
                }
                else
                {
                    st.Life.Apply(health, target.ShieldRatio, target.PoiseRatio, target.HasPoise,
                        target.Rigid, target.Airborne, target.Down, target.Darkened,
                        target.HitSeq, PlayerHudMotionSettings.StaticFeedback);
                    if (stableRows)
                    {
                        var old = _lastTargets[i];
                        if (!SameRow(old, target))
                            stableRows = false;
                        else if (Band(old) != Band(target) || (old.Hp > 0) != (target.Hp > 0))
                            wholeRows |= 1 << i;
                        else
                        {
                            if (old.Hits != target.Hits)
                            {
                                // Only trigger a full-row repaint when HIT chip appears/disappears,
                                // changes digit-width (shifting nameLeft), or lives on a compact row.
                                if (compact || (old.Hits > 0) != (target.Hits > 0) || DigitCount(old.Hits) != DigitCount(target.Hits))
                                    wholeRows |= 1 << i;
                                else
                                    changedHits |= 1 << i;
                            }
                            if (old.Hp != target.Hp || old.HpMax != target.HpMax)
                                changedHealth |= 1 << i;
                            else if (old.Shield != target.Shield || old.ShieldMax != target.ShieldMax ||
                                old.Poise != target.Poise || old.Flags != target.Flags || old.HitSeq != target.HitSeq)
                                changedBars |= 1 << i;
                        }
                    }
                }

                if (PlayerHudMotionSettings.StaticFeedback || compact || target.Hits <= 0)
                    st.ComboPulseAgeMs = ComboPulseDurationMs;
                else if (target.Hits > st.LastHits)
                    st.ComboPulseAgeMs = 0;
                st.LastHits = target.Hits;
            }
            foreach (var old in _lastTargets)
            {
                if (!_activeIds.Contains(old.Id)) _states.Remove(old.Id);
                if (old.Doll != null && _requestedDolls.Contains(old.PortraitKey) && !ContainsPortrait(targets, old.PortraitKey))
                    _requestedDolls.Remove(old.PortraitKey);
            }
            RequestPendingDollPortraits(targets);
        }

        var layout = BoundsForTargets(targets);
        // TL 状态列实际底边上报分区仲裁，BL fallback 消息据此让位（ADR D5）。
        HudZoneLayout.ReportTopLeftBottom(TopLeftBottomFor(targets, Suppressed || s == null));
        if (!targetsChanged && layout == _lastLayout && Suppressed == _lastSuppressed) return;
        bool local = stableRows && (changedHealth | changedBars | changedHits | wholeRows) != 0 && layout == _lastLayout && !Suppressed && !_lastSuppressed;
        var previous = _lastTargets;
        _lastTargets = targets; _lastLayout = layout; _lastSuppressed = Suppressed;
        if (local) NotifyVisualChange(TrackDamage(targets.Length, changedBars, changedHealth, previous, wholeRows, changedHits));
        else NotifyVisualChange(targetsChanged ? HudRepaintRegions.AuthoritativeWidget : EventArgs.Empty);
    }

    private static bool SameRow(PlayerHudFocusTarget old, PlayerHudFocusTarget next) =>
        old.Id == next.Id && old.Role == next.Role && old.Name == next.Name && old.Icon == next.Icon &&
        old.PortraitKey == next.PortraitKey && old.Compact == next.Compact &&
        (ReferenceEquals(old.Doll, next.Doll) || (old.Doll != null && next.Doll != null &&
            old.Doll.Count == next.Doll.Count && old.Doll.All(pair =>
                next.Doll.TryGetValue(pair.Key, out var value) && value == pair.Value)));

    internal static float TopLeftBottomFor(int buffCount, int targetCount, bool hidden) =>
        TopLeftBottomFor(buffCount, targetCount, hidden, 0);
    internal static float TopLeftBottomFor(int buffCount, int targetCount, bool hidden, int allyCount) =>
        hidden || targetCount == 0 ? 0f : BoundsForBuffCount(buffCount, targetCount, allyCount).Bottom;
    internal static float TopLeftBottomFor(PlayerHudFocusTarget[]? rawOrOrdered, bool hidden) =>
        hidden || rawOrOrdered == null || rawOrOrdered.Length == 0 ? 0f : BoundsForTargets(rawOrOrdered).Bottom;

    // Screen warnings follow the art contract. The shared life core keeps its own trail and heal policy.
    internal static int Band(PlayerHudFocusTarget target) =>
        target.Role != "protect" || target.HpMax <= 0 ? 0 :
        target.Hp < target.HpMax * .30 ? 2 : target.Hp <= target.HpMax * .60 ? 1 : 0;

    public override void Tick(int deltaMs)
    {
        if (!Visible || Snapshot is not { Vitals.Paused: false } || PlayerHudMotionSettings.StaticFeedback || deltaMs <= 0) return;
        int step = deltaMs;
        bool changed = false;
        int changedHits = 0;
        int changedBars = 0;
        var targets = _lastTargets;

        for (int i = 0; i < targets.Length; i++)
        {
            if (!_states.TryGetValue(targets[i].Id, out var st)) continue;
            if (st.Life.Tick(step))
            {
                changed = true;
                changedBars |= 1 << i;
            }

            if (st.ComboPulseAgeMs < ComboPulseDurationMs)
            {
                int oldBucket = st.ComboPulseAgeMs / 25;
                st.ComboPulseAgeMs = (int)Math.Min(ComboPulseDurationMs, (long)st.ComboPulseAgeMs + step);
                if (st.ComboPulseAgeMs / 25 != oldBucket || st.ComboPulseAgeMs >= ComboPulseDurationMs)
                {
                    changedHits |= 1 << i;
                    changed = true;
                }
            }
        }

        if (!changed) return;
        NotifyVisualChange(TrackDamage(targets.Length, changedBars, changedHits: changedHits));
    }

    private enum ChipEmblem { None, Diamond, HostileSlash, BossSlash }

    private readonly record struct ChipStyle(
        Color Fill, Color Edge, Color Ink,
        ChipEmblem Emblem = ChipEmblem.None, Color EmblemColor = default, float EdgeWidth = 0.7f);

    private static float PrimaryBadgeWidth(UnitSemanticIdentity id) => id.IsProtect ? 52f : 32f;

    private static RectangleF HitChipBounds(RectangleF row, PlayerHudFocusTarget target, TargetVisualState state)
    {
        var portrait = Portrait(row);
        float by = row.Top + (row.Top == 0 ? 4 : 3);
        float badgeW = PrimaryBadgeWidth(ResolveIdentity(target));
        float hitLeft = portrait.Right + 4.8f + badgeW + 4.5f;
        float hitW = state.HitWidth > 0 ? state.HitWidth : 44f;
        return new RectangleF(hitLeft, by, hitW, 12f);
    }

    // A pure trail/fill/shield/poise/hitFlash change only affects pixels inside the dual life track;
    // combo hit count / pulse updates only affect the HIT chip rectangle.
    private EventArgs TrackDamage(int count, int changedBars, int changedHealth = 0, PlayerHudFocusTarget[]? previous = null,
        int wholeRows = 0, int changedHits = 0)
    {
        var viewport = Viewport;
        float scale = viewport.Height / 576f;
        if (scale <= 0) return EventArgs.Empty;
        int all = changedBars | changedHealth | changedHits | wholeRows;
        _damageScratch.Clear();
        int trackPad = Math.Max(1, (int)Math.Ceiling(scale * 0.75f + 1.0f));
        for (int i = 0; i < count; i++)
        {
            if ((all & (1 << i)) == 0) continue;
            var row = RowBoundsFor(_lastTargets, i);
            if ((wholeRows & (1 << i)) != 0)
            {
                // The critical glow, band shift, or HIT chip show/hide can affect the
                // whole card. The centered GDI stroke also covers the half-pixel sample
                // fringe: the Boss lower edge changes a second pixel at 1080p.
                _damageScratch.Add(ToPixels(row, viewport, scale, Math.Max(1, (int)Math.Ceiling(scale * 0.5f + 0.5f))));
                continue;
            }
            var rowPx = ToPixels(row, viewport, scale, 0);
            if (((changedBars | changedHealth) & (1 << i)) != 0)
            {
                var trackPx = ToPixels(LifeTrack(row), viewport, scale, trackPad);
                _damageScratch.Add(Rectangle.Intersect(trackPx, rowPx));
            }
            if (previous != null && (changedHealth & (1 << i)) != 0)
                _damageScratch.Add(ToPixels(ReadoutDamage(row, previous[i], _lastTargets[i]), viewport, scale, 2));
            if ((changedHits & (1 << i)) != 0 && !Secondary(row) && _states.TryGetValue(_lastTargets[i].Id, out var st))
            {
                var hitPx = ToPixels(HitChipBounds(row, _lastTargets[i], st), viewport, scale, 2);
                _damageScratch.Add(Rectangle.Intersect(hitPx, rowPx));
            }
        }
        return new HudRepaintRegions(_damageScratch.ToArray(), authoritative: previous != null);
    }

    private static Rectangle ToPixels(RectangleF r, Rectangle viewport, float scale, int padding) =>
        Rectangle.FromLTRB(viewport.Left + (int)Math.Floor(r.Left * scale) - padding,
            viewport.Top + (int)Math.Floor(r.Top * scale) - padding,
            viewport.Left + (int)Math.Ceiling(r.Right * scale) + padding,
            viewport.Top + (int)Math.Ceiling(r.Bottom * scale) + padding);

    private static bool Secondary(RectangleF row) => row.Height == 23f;
    private static bool Stacked(RectangleF row) => row.Width <= (ColumnWidth - 4) / 4;

    private static RectangleF Portrait(RectangleF row)
    {
        if (!Secondary(row))
        {
            bool first = row.Top == 0;
            float pad = first ? 3.5f : 3f;
            return new(row.X + 5.2f, row.Y + pad, first ? 26 : 24, row.Height - 2 * pad);
        }
        bool stacked = Stacked(row);
        return new(row.X + (stacked ? 5.8f : 6.5f), row.Y + 3,
            stacked ? (row.Width < 50 ? 11 : 14) : 17, stacked ? 14.3f : row.Height - 6);
    }

    private static RectangleF LifeTrack(RectangleF row)
    {
        var p = Portrait(row);
        if (!Secondary(row))
        {
            bool first = row.Top == 0;
            float x = p.Right + 4.8f;
            return new(x, row.Bottom - (first ? 13.8f : 12.6f), row.Right - 6 - x, first ? 10.6f : 9.6f);
        }
        bool stacked = Stacked(row);
        float left = stacked ? p.X : p.Right + 4.5f;
        return new(left, row.Bottom - (stacked ? 4.5f : 7.6f), row.Right - (stacked ? 3 : 5) - left, stacked ? 3.3f : 5.0f);
    }

    private float _digitAdvance, _slashAdvance, _percentReserveWidth;
    private float ReservedHpWidth(PlayerHudFocusTarget target)
    {
        if (_digitAdvance == 0)
        {
            for (char digit = '0'; digit <= '9'; digit++)
                _digitAdvance = Math.Max(_digitAdvance, _numbers.Width(digit.ToString(), 11, HpReadoutMaxWidth));
            _slashAdvance = _numbers.Width("/", 11, HpReadoutMaxWidth);
            _percentReserveWidth = Math.Max(26f, _numbers.Width("100%", 10.2f, 36f));
        }
        int maxDigits = PlayerHudNumberFormat.Full(target.HpMax).Length;
        int digits = Math.Max(maxDigits, PlayerHudNumberFormat.Full(target.Hp).Length) + maxDigits;
        return Math.Min(HpReadoutMaxWidth, digits * _digitAdvance + _slashAdvance);
    }

    private float ReservedWidth(PlayerHudFocusTarget target) => ReservedHpWidth(target) + 4.5f + _percentReserveWidth;

    private static (float Left, float Right) SecondaryTextEdges(RectangleF row, RectangleF portrait) =>
        (portrait.Right + (Stacked(row) ? 2.6f : 4.5f), row.Right - (Stacked(row) ? 3f : 5f));

    private static float NarrowPercentWidth(float left, float right) => Math.Min(26f, right - left);

    private RectangleF ReadoutDamage(RectangleF row, PlayerHudFocusTarget old, PlayerHudFocusTarget target)
    {
        if (Secondary(row))
        {
            var (headerLeft, right) = SecondaryTextEdges(row, Portrait(row));
            bool stacked = Stacked(row);
            // In a cell with an HP pair, the fitted numbers also move the name's
            // ellipsis and can toggle its HIT badge. Both old and new ink live in this header.
            float readoutLeft = row.Width >= 140f ? headerLeft : right - NarrowPercentWidth(headerLeft, right);
            return RectangleF.FromLTRB(readoutLeft - 2, row.Y + (stacked ? 8 : 1),
                row.Right, row.Y + (stacked ? 19 : 16));
        }
        float reserve = ReservedWidth(target);
        float left = reserve == ReservedWidth(old) ? row.Right - 6 - reserve : Portrait(row).Right;
        return RectangleF.FromLTRB(left - 3, row.Top + 1, row.Right - 2, row.Top + 20);
    }

    protected override void PaintLogical(Graphics g)
    {
        var targets = _lastTargets;
        float scale = Scale;
        float tx, ty, sx, sy;
        using (var transform = g.Transform)
        {
            var e = transform.Elements;
            sx = e[0]; sy = e[3]; tx = e[4]; ty = e[5];
        }
        using var clip = g.Clip;
        var prevSmooth = g.SmoothingMode;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        try
        {
            var (pCount, hCount) = CountFactions(targets);
            bool mixed = pCount > 0 && hCount > 0;

            void PaintCompactStrip(float stripY, bool hostileStrip, int startIndex, int cellCount)
            {
                if (cellCount <= 0) return;
                var strip = new RectangleF(6, stripY, ColumnWidth, 23);
                if (clip.IsVisible(RectangleF.Inflate(strip, 1, 1)))
                {
                    if (hostileStrip)
                        MetalPlate(g, strip, 2, 5, 2, 2, 0x281b1d, 0x150f10, 0x0c090a,
                            Color.FromArgb(182, 194, 102, 92), .85f, sx, sy, tx, ty);
                    else
                        MetalPlate(g, strip, 2, 5, 2, 2, 0x16272b, 0x0d1619, 0x080c0e,
                            Color.FromArgb(188, 86, 200, 214), .85f, sx, sy, tx, ty);
                    if (cellCount > 1)
                    {
                        using var divider = new Pen(hostileStrip
                            ? Color.FromArgb(68, 214, 134, 124)
                            : Color.FromArgb(68, 122, 214, 224), .8f);
                        for (int k = 1; k < cellCount; k++)
                        {
                            var cell = RowBoundsFor(targets, startIndex + k);
                            g.DrawLine(divider, cell.Left + 1.5f, cell.Top + 2.5f, cell.Left - 1.5f, cell.Bottom - 2.5f);
                        }
                    }
                }
            }

            if (!mixed)
            {
                if (targets.Length > 2)
                    PaintCompactStrip(74f, hostileStrip: pCount == 0, startIndex: 2, cellCount: targets.Length - 2);
            }
            else
            {
                if (pCount >= 2)
                    PaintCompactStrip(38f, hostileStrip: false, startIndex: 1, cellCount: pCount - 1);
                if (hCount >= 2)
                {
                    float protectBottom = pCount == 1 ? 36f : 61f;
                    PaintCompactStrip(protectBottom + FactionGap + 36f, hostileStrip: true, startIndex: pCount + 1, cellCount: hCount - 1);
                }
            }

            for (int i = 0; i < targets.Length; i++)
            {
                var row = RowBoundsFor(targets, i);
                if (clip.IsVisible(RectangleF.Inflate(row, 2f, 2f)))
                    PaintRow(g, clip, targets[i], row, scale, sx, sy, tx, ty);
            }
        }
        finally
        {
            g.SmoothingMode = prevSmooth;
        }
    }

    private static PointF[] ChamferedPlaque(RectangleF r, float tl = 2.5f, float tr = 3f, float br = 5.5f, float bl = 2.5f) =>
    [
        new(r.Left + tl, r.Top),
        new(r.Right - tr, r.Top),
        new(r.Right, r.Top + tr),
        new(r.Right, r.Bottom - br),
        new(r.Right - br, r.Bottom),
        new(r.Left + bl, r.Bottom),
        new(r.Left, r.Bottom - bl),
        new(r.Left, r.Top + tl)
    ];

    private static Color Rgb(int value) => Color.FromArgb(unchecked((int)0xff000000) | value);

    private void MetalPlate(Graphics g, RectangleF r, float tl, float tr, float br, float bl,
        int top, int middle, int bottom, Color rim, float rimWidth, float sx, float sy, float tx, float ty)
    {
        float ox = r.Left * sx + tx, oy = r.Top * sy + ty;
        int left = (int)Math.Floor(ox) - 3, topPx = (int)Math.Floor(oy) - 3;
        float dx = ox - left, dy = oy - topPx;
        int w = (int)Math.Ceiling(r.Width * sx) + 7, h = (int)Math.Ceiling(r.Height * sy) + 7;
        var stampKey = (r, top, middle, bottom, rim.ToArgb(), rimWidth, sx, dx, dy);
        if ((long)w * h * 4 <= 768 * 1024)
        {
            if (!_plates.TryGetValue(stampKey, out var tile))
            {
                if (_plateBytes + (long)w * h * 4 > 2 * 1024 * 1024) ClearPlates();
                tile = new Bitmap(w, h, System.Drawing.Imaging.PixelFormat.Format32bppPArgb);
                using var local = Graphics.FromImage(tile);
                local.SmoothingMode = g.SmoothingMode;
                local.TranslateTransform(dx - r.Left * sx, dy - r.Top * sy);
                local.ScaleTransform(sx, sy);
                DrawPlate(local, r, ChamferedPlaque(r, tl, tr, br, bl), top, middle, bottom, rim, rimWidth);
                _plates.Add(stampKey, tile);
                _plateBytes += (long)w * h * 4;
            }
            var saved = g.Save(); g.ResetTransform();
            try { g.DrawImageUnscaled(tile, left, topPx); } finally { g.Restore(saved); }
            return;
        }
        DrawPlate(g, r, ChamferedPlaque(r, tl, tr, br, bl), top, middle, bottom, rim, rimWidth);
    }

    private readonly Dictionary<(RectangleF,int,int,int,int,float,float,float,float),Bitmap> _plates=new();
    private long _plateBytes;
    private void ClearPlates()
    {
        foreach(var tile in _plates.Values) tile.Dispose();
        _plates.Clear(); _plateBytes=0;
    }

    private void DrawPlate(Graphics g, RectangleF r, PointF[] points, int top, int middle, int bottom, Color rim, float rimWidth)
    {
        var key = (r,top,middle,bottom);
        if (!_plateFills.TryGetValue(key, out var gradient))
        {
            gradient = new LinearGradientBrush(r, Rgb(top), Rgb(bottom), LinearGradientMode.Vertical);
            gradient.InterpolationColors = new ColorBlend(3) { Colors = [Rgb(top),Rgb(middle),Rgb(bottom)], Positions = [0f,.62f,1f] };
            _plateFills.Add(key,gradient);
        }
        using var edge = new Pen(rim, rimWidth);
        g.FillPolygon(gradient, points);
        g.DrawPolygon(edge, points);
        using var sheen = new Pen(Color.FromArgb(51,228,232,236), .75f);
        g.DrawLine(sheen,r.Left + 3,r.Top + .9f,r.Right - 4.5f,r.Top + .9f);
    }

    private static Color Accent(UnitSemanticIdentity id) => Rgb(
        id.Danger == UnitDangerBand.Critical ? 0xff6656 :
        id.Danger == UnitDangerBand.Warn ? 0xe4b252 :
        id.IsBoss ? 0xde443a :
        id.IsHostile ? 0xc65c52 :
        0x52cad6);

    private static Color HealthInk(UnitSemanticIdentity id) => Rgb(
        id.Danger == UnitDangerBand.Critical ? 0xff8a78 :
        id.Danger == UnitDangerBand.Warn ? 0xf1c970 :
        id.IsHostile ? 0xf5eceb : 0xeef5f4);

    private static Color PercentInk(UnitSemanticIdentity id) => Rgb(
        id.Danger == UnitDangerBand.Critical ? 0xff9c88 :
        id.Danger == UnitDangerBand.Warn ? 0xf6cf74 :
        id.IsBoss ? 0xf69e92 :
        id.IsHostile ? 0xe89288 :
        0x86eef6);

    // Aligned with AS2 world nameplate relation colors (ally green #00FF00 / enemy red #FF2222),
    // lifted for legibility on dark V3.8 gunmetal plates and kept invariant across danger states.
    private static Color NameInk(UnitSemanticIdentity id) => Rgb(
        id.IsBoss ? 0xffb4aa :
        id.IsHostile ? 0xff9e94 :
        0xa6f2c4);

    // Protect keeps an inverted high-luminance plaque + dark ink across all danger bands so mission
    // identity stays pre-attentive and colorblind-safe; danger only adds rim accents and warning tags.
    private static ChipStyle RoleChipStyle(UnitSemanticIdentity id, bool mini)
    {
        if (id.IsProtect)
        {
            Color edge = id.Danger == UnitDangerBand.Critical ? Rgb(0xff6656) :
                id.Danger == UnitDangerBand.Warn ? Rgb(0xe8b24a) : Rgb(0xe8fcfd);
            float edgeW = id.Danger == UnitDangerBand.Critical ? 1.1f : id.Danger == UnitDangerBand.Warn ? 0.95f : 0.7f;
            return new(Rgb(0xc8f1f4), edge, Rgb(0x0b1618),
                mini ? ChipEmblem.None : ChipEmblem.Diamond, Rgb(0x0b1618), edgeW);
        }
        if (id.IsBoss)
            return new(Rgb(0x4a1718), Rgb(0xe87264), Color.White,
                mini ? ChipEmblem.None : ChipEmblem.BossSlash, Rgb(0xc83a32), 0.75f);
        return new(Rgb(0x331b1c), Rgb(0xc46a62), Rgb(0xfceceb),
            mini ? ChipEmblem.None : ChipEmblem.HostileSlash, Rgb(0xc4564e), 0.7f);
    }

    private void PaintRow(Graphics g, Region clip, PlayerHudFocusTarget target, RectangleF row, float scale,
        float sx, float sy, float tx, float ty)
    {
        bool compact = Secondary(row);
        var id = ResolveIdentity(target);
        var portrait = Portrait(row);
        var state = _states[target.Id];
        if (!compact)
        {
            bool first = row.Top == 0;
            // Keep outer card rim static per semantic identity so combo pulses never thrash _plates cache
            // or trigger whole-row repaints; the HIT chip border carries the combo pulse.
            var rim = _hoverId == target.Id ? Color.White :
                id.Danger == UnitDangerBand.Critical ? Rgb(0xff6656) :
                id.Danger == UnitDangerBand.Warn ? Color.FromArgb(215, 232, 184, 88) :
                id.IsBoss ? Color.FromArgb(218, 224, 96, 82) :
                id.IsHostile ? Color.FromArgb(190, 196, 102, 92) :
                Color.FromArgb(205, 88, 206, 218);
            int top = id.Danger == UnitDangerBand.Critical ? 0x361717 :
                id.Danger == UnitDangerBand.Warn ? 0x292316 :
                id.IsBoss ? 0x321b1e : id.IsHostile ? 0x281b1d : 0x16272b;
            int mid = id.Danger == UnitDangerBand.Critical ? 0x190b0c :
                id.Danger == UnitDangerBand.Warn ? 0x15120c :
                id.IsBoss ? 0x1a0e10 : id.IsHostile ? 0x150f10 : 0x0d1619;
            int bot = id.Danger == UnitDangerBand.Critical ? 0x0c0708 :
                id.Danger == UnitDangerBand.Warn ? 0x0b0a08 :
                id.IsBoss ? 0x0d0809 : id.IsHostile ? 0x0c090a : 0x080c0e;
            float rimWidth = id.Danger == UnitDangerBand.Critical ? 1.25f :
                id.IsBoss ? 1.05f : id.Danger == UnitDangerBand.Warn ? 1.0f : 0.9f;
            MetalPlate(g, row, first ? 0 : 2.5f, first ? 0 : 4, 6, first ? 4 : 2.5f,
                top, mid, bot, rim, rimWidth, sx, sy, tx, ty);
        }
        var bladeRect = new RectangleF(row.X + (compact ? 2.5f : 1.3f), row.Y + (row.Top == 0 ? 1.5f : 3f),
            compact ? 2.2f : id.IsBoss ? 2.5f : 2.3f, row.Height - (row.Top == 0 ? 4.5f : 6f));
        if (clip.IsVisible(RectangleF.Inflate(bladeRect, 1f, 1f)))
        {
            using var blade = new SolidBrush(Accent(id));
            g.FillRectangle(blade, bladeRect);
        }
        if (clip.IsVisible(RectangleF.Inflate(portrait, 2, 2)))
        {
            PaintPortrait(g, portrait, target, id);
            if (id.Danger == UnitDangerBand.Critical)
            {
                var tag = new RectangleF(portrait.Right - 7.5f, portrait.Top, 9, 9);
                using var red = new SolidBrush(Rgb(0xb72b22));
                g.FillRectangle(red, tag);
                g.DrawString("!", _denseFont, Brushes.White, tag, _center);
            }
            else if (id.Danger == UnitDangerBand.Warn)
            {
                using var warn = new SolidBrush(Rgb(0xe4b252));
                g.FillPolygon(warn, new PointF[] { new(portrait.Right - 4.8f, portrait.Top), new(portrait.Right, portrait.Top), new(portrait.Right, portrait.Top + 4.8f) });
            }
        }
        var track = LifeTrack(row);
        if (clip.IsVisible(RectangleF.Inflate(track, 2.5f, 2.5f)))
        {
            var visual = state.Life.Visual with { Critical = id.Danger == UnitDangerBand.Critical };
            var style = FillStyle(id);
            UnitLifeBarPainter.Paint(g, track, visual, style, PlayerHudMotionSettings.EventStrength, sx, sy, tx, ty);
        }
        if (!clip.IsVisible(new RectangleF(row.X, row.Top, row.Width, compact ? 18.5f : 20.5f))) return;
        if (compact) PaintSecondaryText(g, clip, target, state, row, portrait, id, scale);
        else PaintPrimaryText(g, clip, target, state, row, portrait, id, scale);
    }

    private void PaintSecondaryText(Graphics g, Region clip, PlayerHudFocusTarget target, TargetVisualState state,
        RectangleF row, RectangleF portrait, UnitSemanticIdentity id, float scale)
    {
        bool stacked = Stacked(row);
        var (left, right) = SecondaryTextEdges(row, portrait);
        string percent = PlayerHudResourceStyle.Percent(target.Hp, target.HpMax);
        using var nameBrush = new SolidBrush(NameInk(id));

        if (row.Width >= 220f)
        {
            // Single compact cell (290px): full role badge (identity preserved at all danger bands) + optional HIT + name + % + full HP.
            var badge = new RectangleF(left, row.Y + 1.5f, id.IsProtect ? 44f : 30f, 11f);
            if (clip.IsVisible(RectangleF.Inflate(badge, 2, 2)))
                Chip(g, badge, RoleChipStyle(id, mini: false), id.IsBoss ? "Boss" : id.IsHostile ? "交战" : "保护");
            left = badge.Right + 4f;

            string exact = PlayerHudNumberFormat.Full(target.Hp) + "/" + PlayerHudNumberFormat.Full(target.HpMax);
            float hpW = _numbers.DrawRight(g, exact, right, row.Y + 11.8f, 9.6f, scale, 82f, HealthInk(id), compactThreshold: ExactHpCompactThreshold);
            float pctW = _numbers.DrawRight(g, percent, right - hpW - 4f, row.Y + 11.8f, 9.2f, scale, 28f, PercentInk(id));
            float nameRight = right - hpW - pctW - 9f;

            if (target.Hits > 0 && nameRight - left >= 58f)
            {
                string hitText = target.Hits.ToString(CultureInfo.InvariantCulture) + " HIT";
                float hitW = Math.Clamp((float)Math.Ceiling(g.MeasureString(hitText, _denseFont, PointF.Empty, _label).Width) + 8f, 32f, 52f);
                var hitRect = new RectangleF(left, row.Y + 1.5f, hitW, 11f);
                if (clip.IsVisible(RectangleF.Inflate(hitRect, 2, 2)))
                    Chip(g, hitRect, new(Rgb(0x171c1e), Color.FromArgb(142 + (int)(64 * state.ComboPulse), 192, 202, 200), Color.White), hitText);
                left += hitW + 4f;
            }
            if (nameRight > left)
                g.DrawString(state.GetSanitizedName(target.Name), _shortFont, nameBrush,
                    new RectangleF(left, row.Y + 1f, nameRight - left, 13f), _label);
            return;
        }

        if (row.Width >= 140f)
        {
            // Two compact cells (~145px): mini 1-char role tag + name + compact HP + %.
            var mini = new RectangleF(left, row.Y + 2f, 12f, 10.5f);
            if (clip.IsVisible(RectangleF.Inflate(mini, 1, 1)))
                Chip(g, mini, RoleChipStyle(id, mini: true), id.IsBoss ? "首" : id.IsHostile ? "战" : "护");
            left = mini.Right + 3f;

            float pctW = _numbers.DrawRight(g, percent, right, row.Y + 11.8f, 9.2f, scale, 26f, PercentInk(id));
            string compactHp = DenseValue(target.Hp) + "/" + DenseValue(target.HpMax);
            float hpW = _numbers.DrawRight(g, compactHp, right - pctW - 3.5f, row.Y + 11.8f, 8.8f, scale, 52f, HealthInk(id));
            float nameWidth = right - pctW - hpW - 7.5f - left;
            if (nameWidth > 4f)
                g.DrawString(state.GetSanitizedName(target.Name), _shortFont, nameBrush,
                    new RectangleF(left, row.Y + 1f, nameWidth, 13f), _label);
            return;
        }

        float numberWidth = NarrowPercentWidth(left, right);
        if (!stacked)
        {
            var mini = new RectangleF(left, row.Y + 2.2f, 11.5f, 10f);
            if (clip.IsVisible(RectangleF.Inflate(mini, 1, 1)))
                Chip(g, mini, RoleChipStyle(id, mini: true), id.IsBoss ? "首" : id.IsHostile ? "战" : "护");
            left = mini.Right + 2.5f;
        }
        float narrowNameWidth = (stacked ? right : right - numberWidth - 3) - left - 1;
        var nameBounds = new RectangleF(left, row.Y + (stacked ? 0 : 1), narrowNameWidth, stacked ? 11 : 14);
        if (narrowNameWidth > 0 && clip.IsVisible(RectangleF.Inflate(nameBounds, 2, 2)))
            g.DrawString(state.GetSanitizedName(target.Name), stacked ? _denseFont : _shortFont,
                nameBrush, nameBounds, _label);
        _numbers.DrawRight(g, percent, right, row.Y + (stacked ? 17.1f : 11.8f),
            stacked ? 8f : 8.4f, scale, Math.Max(1, numberWidth), PercentInk(id));
    }

    private void PaintPrimaryText(Graphics g, Region clip, PlayerHudFocusTarget target, TargetVisualState state,
        RectangleF row, RectangleF portrait, UnitSemanticIdentity id, float scale)
    {
        float by = row.Top + (row.Top == 0 ? 4 : 3);
        var badge = new RectangleF(portrait.Right + 4.8f, by, PrimaryBadgeWidth(id), 12);
        if (clip.IsVisible(RectangleF.Inflate(badge, 2, 2)))
            Chip(g, badge, RoleChipStyle(id, mini: false), id.IsBoss ? "Boss" : id.IsHostile ? "交战" : "保护目标");
        float right = row.Right - 6;
        float totalReserve = ReservedWidth(target);
        if (clip.IsVisible(new RectangleF(right - totalReserve - 4, by - 4, totalReserve + 8, 20)))
        {
            string exact = PlayerHudNumberFormat.Full(target.Hp) + "/" + PlayerHudNumberFormat.Full(target.HpMax);
            float hpW = _numbers.DrawRight(g, exact, right, by + 10.2f, 11, scale, HpReadoutMaxWidth, HealthInk(id), compactThreshold: double.PositiveInfinity);
            string pct = PlayerHudResourceStyle.Percent(target.Hp, target.HpMax);
            _numbers.DrawRight(g, pct, right - hpW - 4.5f, by + 10.2f, 10.2f, scale, _percentReserveWidth, PercentInk(id));
        }
        float nameLeft = badge.Right + 4.5f;
        float nameRight = right - totalReserve - 4;
        string name = state.GetSanitizedName(target.Name);
        if (state.MeasuredName != name || state.MeasuredScale != scale)
        {
            state.NameWidth = g.MeasureString(name, _font, PointF.Empty, _label).Width;
            state.MeasuredName = name;
            state.MeasuredScale = scale;
        }
        if (target.Hits > 0)
        {
            int hitDigits = DigitCount(target.Hits);
            if (state.MeasuredHitDigits != hitDigits || state.HitScale != scale)
            {
                string sample = hitDigits switch
                {
                    1 => "8 HIT",
                    2 => "88 HIT",
                    3 => "888 HIT",
                    4 => "8888 HIT",
                    _ => new string('8', hitDigits) + " HIT"
                };
                state.HitWidth = Math.Max(38, (float)Math.Ceiling(g.MeasureString(sample, _badgeFont, PointF.Empty, _label).Width) + 8);
                state.MeasuredHitDigits = hitDigits;
                state.HitScale = scale;
            }
            float width = state.HitWidth;
            if (nameRight - nameLeft >= width + 24f)
            {
                var hit = new RectangleF(nameLeft, by, width, 12);
                if (clip.IsVisible(RectangleF.Inflate(hit, 2, 2)))
                {
                    string hitText = target.Hits.ToString(CultureInfo.InvariantCulture) + " HIT";
                    Chip(g, hit, new(Rgb(0x171c1e), Color.FromArgb(138 + (int)(68 * state.ComboPulse), 192, 202, 200), Color.White), hitText);
                }
                nameLeft += width + 5;
            }
        }
        if (nameRight > nameLeft && clip.IsVisible(new RectangleF(nameLeft - 2, by - 4, nameRight - nameLeft + 4, 20)))
        {
            using var ink = new SolidBrush(NameInk(id));
            g.DrawString(name, _font, ink, new RectangleF(nameLeft, by - 2, nameRight - nameLeft, 16), _label);
        }
    }

    private void Chip(Graphics g, RectangleF r, ChipStyle style, string text)
    {
        _chipPoly[0] = new(r.Left + 2.4f, r.Top);
        _chipPoly[1] = new(r.Right, r.Top);
        _chipPoly[2] = new(r.Right - 2.4f, r.Bottom);
        _chipPoly[3] = new(r.Left, r.Bottom);
        using var brush = new SolidBrush(style.Fill);
        using var pen = new Pen(style.Edge, style.EdgeWidth);
        g.FillPolygon(brush, _chipPoly);
        g.DrawPolygon(pen, _chipPoly);
        var textRect = r;
        if (style.Emblem == ChipEmblem.BossSlash)
        {
            using var slash = new Pen(style.EmblemColor, 2.3f);
            g.DrawLine(slash, r.Left + 4f, r.Top + .8f, r.Left + 1.8f, r.Bottom - .8f);
        }
        else if (style.Emblem == ChipEmblem.HostileSlash)
        {
            using var slash = new Pen(style.EmblemColor, 1.4f);
            g.DrawLine(slash, r.Left + 3.6f, r.Top + .9f, r.Left + 1.5f, r.Bottom - .9f);
        }
        else if (style.Emblem == ChipEmblem.Diamond)
        {
            float cx = r.Left + 5.8f;
            float cy = r.Top + r.Height * 0.5f;
            float half = 2.2f;
            PointF[] diamond = [new(cx, cy - half), new(cx + half, cy), new(cx, cy + half), new(cx - half, cy)];
            using var emblemBrush = new SolidBrush(style.EmblemColor);
            g.FillPolygon(emblemBrush, diamond);
            textRect = new RectangleF(r.Left + 7.8f, r.Top, r.Width - 9.0f, r.Height);
        }
        using var inkBrush = new SolidBrush(style.Ink);
        g.DrawString(text, _badgeFont, inkBrush, textRect, _center);
    }

    private void PaintPortrait(Graphics g, RectangleF rect, PlayerHudFocusTarget target, UnitSemanticIdentity id)
    {
        var poly = ChamferedPlaque(rect, 1.5f, 1.5f, 2.5f, 1.5f);
        using (var well = new SolidBrush(Color.FromArgb(246, 12, 15, 17)))
            g.FillPolygon(well, poly);

        Bitmap? bmp = ResolvePortraitBitmap(target);
        if (bmp != null)
        {
            var inner = new RectangleF(rect.X + 1f, rect.Y + 1f, rect.Width - 2f, rect.Height - 2f);
            var saved = g.Save();
            try
            {
                using var clipPath = new GraphicsPath();
                clipPath.AddPolygon(poly);
                g.SetClip(clipPath, CombineMode.Intersect);
                _portraits.Draw(g, bmp, inner, Scale);
            }
            finally
            {
                g.Restore(saved);
            }
        }
        else
        {
            var emblem = InitialGlyph(target.Name);
            var glyphColor = id.IsBoss
                ? Color.FromArgb(245, 255, 174, 160)
                : id.IsHostile
                    ? Color.FromArgb(240, 255, 158, 148)
                    : Color.FromArgb(245, 166, 242, 196);
            using var glyphBrush = new SolidBrush(glyphColor);
            using var glyphFormat = new StringFormat(StringFormat.GenericTypographic)
                { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center, FormatFlags = StringFormatFlags.NoWrap };
            g.DrawString(emblem, _initialFont, glyphBrush, rect, glyphFormat);
        }

        var rimColor = id.Danger == UnitDangerBand.Critical
            ? Rgb(0xff6656)
            : id.Danger == UnitDangerBand.Warn
                ? Color.FromArgb(215, 232, 180, 82)
                : id.IsBoss
                    ? Color.FromArgb(225, 228, 96, 82)
                    : id.IsHostile
                        ? Color.FromArgb(205, 198, 98, 88)
                        : Color.FromArgb(210, 68, 206, 222);
        using var rim = new Pen(rimColor, 0.8f);
        g.DrawPolygon(rim, poly);
    }

    private Bitmap? ResolvePortraitBitmap(PlayerHudFocusTarget target)
    {
        if (_icons == null || string.IsNullOrEmpty(target.PortraitKey)) return null;
        if (_icons.TryGet(target.PortraitKey, out var frames) && frames?.First != null)
            return frames.First;
        if (!target.PortraitKey.StartsWith("敌人-", StringComparison.Ordinal)
            && !target.PortraitKey.StartsWith(DollPortraitKey.Prefix, StringComparison.Ordinal)
            && _icons.TryGet("敌人-" + target.PortraitKey, out frames) && frames?.First != null)
            return frames.First;
        return null;
    }

    private static string InitialGlyph(string name)
    {
        if (!string.IsNullOrEmpty(name))
        {
            for (int i = 0; i < name.Length; i++)
            {
                char c = name[i];
                if (!char.IsWhiteSpace(c) && !char.IsControl(c))
                {
                    if (char.IsHighSurrogate(c) && i + 1 < name.Length && char.IsLowSurrogate(name[i + 1]))
                        return name.Substring(i, 2);
                    return c.ToString();
                }
            }
        }
        return "目标";
    }

    internal static string HealthText(PlayerHudFocusTarget target) =>
        Math.Floor(target.Hp).ToString("0", CultureInfo.InvariantCulture) + " / " + Math.Floor(target.HpMax).ToString("0", CultureInfo.InvariantCulture);
    internal static string CompactHealthText(PlayerHudFocusTarget target) =>
        Value(target.Hp) + "/" + Value(target.HpMax);
    internal static string DensePercent(double hp, double maximum) =>
        hp > 0 && hp < maximum / 100d ? "<1%" : PlayerHudResourceStyle.Percent(hp, maximum);

    internal static string DenseValue(double value)
    {
        double magnitude = Math.Abs(value);
        if (magnitude < 10_000) return Math.Floor(value).ToString("0", CultureInfo.InvariantCulture);
        double unit = PlayerHudNumberFormat.Unit(magnitude);
        double scaled = magnitude / unit;
        if (scaled >= 10_000)
        {
            int exponent = (int)Math.Floor(Math.Log10(magnitude));
            double leading = Math.Truncate(value / Math.Pow(10, exponent - 1)) / 10d;
            return leading.ToString("0.#", CultureInfo.InvariantCulture) + "E" + exponent.ToString(CultureInfo.InvariantCulture);
        }
        double factor = scaled < 1000 ? 10d : 1d;
        return (Math.Truncate(value / unit * factor) / factor).ToString("0.#", CultureInfo.InvariantCulture) + PlayerHudNumberFormat.UnitSuffix(unit);
    }

    private static string Value(double value) => Math.Abs(value) >= 1e9
        ? value.ToString("0.##E+0", CultureInfo.InvariantCulture)
        : Math.Floor(value).ToString("0", CultureInfo.InvariantCulture);

    private PlayerHudTarget? Hit(Point screen)
    {
        if (!Visible || !Controller.CanInteract || Snapshot is not { } s || _lastTargets.Length == 0 || Scale <= 0) return null;
        var targets = _lastTargets;
        var pt = Logical(screen);
        for (int i = 0; i < targets.Length; i++)
        {
            var rowRect = RowBoundsFor(targets, i);
            if (rowRect.Contains(pt))
            {
                return new("focusTarget", i, targets[i].Id.ToString(CultureInfo.InvariantCulture),
                    s.Epoch, 0, s.Loadout.Bank, rowRect, Controller.Generation, s.Vitals.Paused);
            }
        }
        return null;
    }

    public override bool TryHitTest(Point screenPt) => Hit(screenPt) != null;
    public object? CapturePointerTarget(Point screen) => Hit(screen);
    public bool NeedsPointerClick => false;

    public override void OnMouseEvent(MouseEventArgs e, MouseEventKind kind)
    {
        if (kind is MouseEventKind.Cancel or MouseEventKind.Leave) { CancelHover(); return; }
        if (kind is not (MouseEventKind.Move or MouseEventKind.Enter)) return;
        var target = Hit(new Point(e.X, e.Y));
        if (target?.Key == _hoverKey) return;
        CancelHover();
        _hoverKey = target?.Key;
        _hoverId = target != null && long.TryParse(target.Key, NumberStyles.None, CultureInfo.InvariantCulture, out long hid) ? hid : -1;
        if (target != null) Controller.ShowTooltip(target);
        Repaint();
    }

    private void CancelHover()
    {
        if (_hoverKey == null) return;
        _hoverKey = null;
        _hoverId = -1;
        Controller.HideTooltip();
        Repaint();
    }

    public override void SetHostSuppressed(bool suppressed)
    {
        if (suppressed) CancelHover();
        base.SetHostSuppressed(suppressed);
    }

    public override void Dispose()
    {
        CancelHover();
        _numbers.Dispose();
        _portraits.Dispose();
        foreach (var fill in _plateFills.Values) fill.Dispose();
        _plateFills.Clear();
        _font.Dispose();
        _badgeFont.Dispose();
        _initialFont.Dispose();
        ClearPlates();
        _shortFont.Dispose();
        _denseFont.Dispose();
        _label.Dispose();
        _center.Dispose();
        base.Dispose();
    }
}
