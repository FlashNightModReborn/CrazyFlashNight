#nullable enable
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Globalization;
using System.Windows.Forms;

namespace CF7Launcher.Guardian.Hud.PlayerInfo;

internal abstract class PlayerHudWidgetBase : INativeHudWidget, INativeHudResumable, IDisposable
{
    protected readonly Control Anchor;
    protected readonly PlayerHudController Controller;
    private readonly FlashCoordinateMapper _mapper;
    protected bool Suppressed, Disposed;
    private Rectangle _lastBounds;
    private bool _lastVisible, _lastAnimation;
    protected PlayerHudSnapshot? Snapshot => Controller.State.Snapshot;
    protected abstract RectangleF LogicalBounds { get; }
    protected virtual PlayerHudGroups ConsumedGroups => PlayerHudGroups.All;
    protected virtual bool HasContent => Snapshot != null;
    protected Rectangle Viewport => RightHudLayout.GetViewportRect(Anchor, _mapper);
    protected float Scale => Viewport.Height / 576f;
    public bool Visible => !Disposed && !Suppressed && HasContent;
    public Rectangle ScreenBounds
    {
        get
        {
            if (!Visible) return Rectangle.Empty;
            var viewport = Viewport; var r = LogicalBounds; var scale = viewport.Height / 576f;
            return Rectangle.FromLTRB((int)Math.Floor(viewport.X + r.Left * scale),
                (int)Math.Floor(viewport.Y + r.Top * scale), (int)Math.Ceiling(viewport.X + r.Right * scale),
                (int)Math.Ceiling(viewport.Y + r.Bottom * scale));
        }
    }
    public event EventHandler? BoundsOrVisibilityChanged;
    public event EventHandler? RepaintRequested;
    public event EventHandler? AnimationStateChanged;
    public virtual bool WantsAnimationTick => false;
    protected PlayerHudWidgetBase(Control anchor, PlayerHudController controller)
    {
        Anchor = anchor; Controller = controller; _mapper = new FlashCoordinateMapper(anchor, 1024, 576);
        controller.State.Changed += OnPacketChanged;
    }
    private void OnPacketChanged()
    {
        if ((Controller.State.NotifyingGroups & ConsumedGroups) != 0) OnStateChanged();
    }
    protected virtual void OnStateChanged() => NotifyVisualChange(EventArgs.Empty);
    protected void NotifyVisualChange(EventArgs damage)
    {
        var bounds = ScreenBounds; var visible = Visible; var animation = WantsAnimationTick;
        if (bounds != _lastBounds || visible != _lastVisible)
        {
            _lastBounds = bounds; _lastVisible = visible;
            BoundsOrVisibilityChanged?.Invoke(this, EventArgs.Empty);
        }
        if (animation != _lastAnimation) { _lastAnimation = animation; AnimationStateChanged?.Invoke(this, EventArgs.Empty); }
        RepaintRequested?.Invoke(this, damage);
    }
    protected void Repaint() => RepaintRequested?.Invoke(this, EventArgs.Empty);
    public virtual void SetHostSuppressed(bool suppressed)
    {
        if (Suppressed == suppressed) return;
        Suppressed = suppressed; OnStateChanged();
    }
    public void Paint(Graphics g, float dpr, Point hudOrigin)
    {
        if (!Visible) return;
        var viewport = Viewport;
        float scale = viewport.Height / 576f;
        if (scale <= 0) return;
        var saved = g.Save();
        try
        {
            g.TranslateTransform(viewport.X - hudOrigin.X, viewport.Y - hudOrigin.Y);
            g.ScaleTransform(scale, scale);
            g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
            PaintLogical(g);
        }
        finally { g.Restore(saved); }
    }
    protected abstract void PaintLogical(Graphics g);
    protected PointF Logical(Point screen) => new((screen.X - Viewport.X) / Scale, (screen.Y - Viewport.Y) / Scale);
    public abstract bool TryHitTest(Point screenPt);
    public abstract void OnMouseEvent(MouseEventArgs e, MouseEventKind kind);
    public virtual void Tick(int deltaMs) { }
    public virtual void Dispose() { Disposed = true; Controller.State.Changed -= OnPacketChanged; }
}

internal static class PlayerHudResourceStyle
{
    // Source: 新版人物文字信息 / 盾槽条 and 韧性条. Layout/labels separate MP from shields.
    internal static readonly Color Shield = Color.FromArgb(0, 255, 255);
    internal static readonly Color ShieldTrack = Color.FromArgb(24, 66, 70);
    internal static readonly Color ShieldEmpty = Color.FromArgb(94, 149, 149);
    internal static readonly Color Poise = Color.FromArgb(255, 204, 0);
    internal static readonly Color PoiseRisk = Color.FromArgb(204, 143, 0);
    internal static readonly Color ExperienceDark = Color.FromArgb(153,153,153);
    internal static readonly Color ExperienceLight = Color.FromArgb(229,229,229);

    internal static string PoiseCaption(PlayerHudPoise? detail) => detail?.Phase switch
    {
        "buffer" => detail.HasStaggerBand ? "缓冲段" : "无踉跄段",
        "stagger" => "踉跄风险", "break" => "破韧风险", "rigid" => "刚体",
        "air" => "浮空", "down" => "倒地", _ => "分界待就绪"
    };
    internal static string PoiseStateLabel(PlayerHudPoise? detail) => detail?.Phase switch
    {
        "stagger" => "踉跄", "break" => "破韧", "rigid" => "刚体", "air" => "浮空", "down" => "倒地", _ => ""
    };

    internal static string Percent(double current, double maximum)
    {
        var percent = maximum > 0 ? current * 100 / maximum : double.NaN;
        return double.IsFinite(percent) ? Math.Floor(percent).ToString("0", CultureInfo.InvariantCulture) + "%" : "--";
    }

    internal static string ShieldReadout(PlayerHudVitals value) => !value.ShieldReady ? "护盾未就绪"
        : !value.ShieldPresent ? ""
        : "盾 " + Math.Floor(value.Shield).ToString("0", CultureInfo.InvariantCulture) + " · " + Percent(value.Shield, value.ShieldMax);

    internal static string ShieldStrengthReadout(PlayerHudShield? detail) => detail?.StrengthKind switch
    {
        "unlimited" => "∞",
        "finite" => detail.Strength > 0 && detail.Strength < 1
            ? detail.Strength < 0.01 ? "<0.01" : detail.Strength.ToString("0.##",CultureInfo.InvariantCulture) : PlayerHudNumberFormat.Full(detail.Strength),
        _ => "--"
    };

    internal static (double Earned, double Required) LevelExperience(PlayerHudVitals value) =>
        (Math.Max(0, value.Experience - value.ExperienceStart), Math.Max(0, value.ExperienceEnd - value.ExperienceStart));

    // Clamp only the presentation; the cumulative XP fact may legitimately exceed several levels.
    internal static string ExperiencePercent(PlayerHudVitals value)
    {
        var (earned, required) = LevelExperience(value);
        return Percent(Math.Min(earned, required), required);
    }

    internal static string ExperienceReadout(PlayerHudVitals value)
    {
        var (earned, required) = LevelExperience(value);
        return required > 0 ? Math.Floor(earned).ToString("0", CultureInfo.InvariantCulture) + "/" + Math.Floor(required).ToString("0", CultureInfo.InvariantCulture)
            : Math.Floor(value.Experience).ToString("0", CultureInfo.InvariantCulture);
    }

    internal static string ExperienceGaugeText(PlayerHudVitals value)
    {
        static string Group(double n) => Math.Floor(n).ToString("#,0", CultureInfo.InvariantCulture).Replace(',', '\u2009');
        var (earned, required) = LevelExperience(value);
        return required > 0 ? Group(earned) + " / " + Group(required) : Group(value.Experience);
    }
}

internal sealed partial class PlayerHudBottomWidget : PlayerHudWidgetBase
{
    internal const float NameVisibleWidth = 126.6f;
    internal const int PoisePulseDurationMs = 260;
    internal const int BankSwitchPulseDurationMs = 180;

    private readonly PlayerHudIconCache _icons;
    private readonly PlayerHudArtCache _art = new();
    private readonly PlayerHudTextCache _numbers = new();
    private readonly GraphicsPath _poiseCells = CreatePoiseCells();
    private sealed record Caption(string Text,GraphicsPath Path);
    private sealed record CountCaption(string Raw,float Available,float Scale,string Text,float Width);
    private readonly CountCaption?[] _countCaptions = new CountCaption?[4];
    // Countdown strings change often; retain only the current caption for each lane (18 base + up to 12 coldSkills).
    private readonly Caption?[] _captions = new Caption?[30];
    private readonly Caption?[] _countdownCaptions = new Caption?[30];
    private readonly Font _spLabel = NativeHudFonts.CreateRoleFont("native.player-info.body",9.3f,FontStyle.Bold|FontStyle.Italic,GraphicsUnit.Pixel);
    private readonly Font _body = NativeHudFonts.CreateRoleFont("native.player-info.body", 10, FontStyle.Regular, GraphicsUnit.Pixel);
    private readonly Font _small = NativeHudFonts.CreateRoleFont("native.player-info.body", 9, FontStyle.Bold, GraphicsUnit.Pixel);
    private readonly Font _nameFont = NativeHudFonts.CreateRoleFont("native.player-info.body", 11, FontStyle.Bold, GraphicsUnit.Pixel);
    private readonly Font _hotkeyFont = NativeHudFonts.CreateRoleFont("native.player-info.body", 9, FontStyle.Bold, GraphicsUnit.Pixel);
    private readonly Font _poiseLabel = NativeHudFonts.CreateRoleFont("native.player-info.body", 10, FontStyle.Bold, GraphicsUnit.Pixel);
    private readonly Font _experienceLabel = NativeHudFonts.CreateRoleFont("native.player-info.body", 7.4f, FontStyle.Bold, GraphicsUnit.Pixel);
    private readonly Font _slotMark = NativeHudFonts.CreateRoleFont("native.player-info.body", 12, FontStyle.Regular, GraphicsUnit.Pixel);
    private PlayerHudTarget? _hover, _down;
    private bool _upMatches;
    private int _resourceHintClock;
    private readonly PlayerHudDeckArt _deck = new();
    private Bitmap? _staticChassis;
    private (int Width, int Height, float ScaleX, float ScaleY, float Dx, float Dy) _staticChassisKey;
    private readonly StringFormat _nameFormat = new(StringFormat.GenericTypographic) { Trimming = StringTrimming.EllipsisCharacter, FormatFlags = StringFormatFlags.NoWrap };
    private readonly StringFormat _rawTextFormat = new(StringFormat.GenericTypographic) { Alignment = StringAlignment.Near, FormatFlags = StringFormatFlags.NoWrap, Trimming = StringTrimming.None };
    private static readonly string[] CombatModes = ["手枪", "手枪2", "长枪", "兵器", "手雷", "空手", "双枪", "长枪副武器"];
    private readonly PlayerHudDenialMotion _denial = new();
    private readonly int[] _readyFlash = new int[30];
    private readonly int[] _observedAmmoCapacity = new int[5];
    private PlayerHudCooldown[]? _lastCooldowns;
    private PlayerHudColdSkill[]? _lastColdSkills;
    private string? _lastPoisePhase;
    private int _poisePulseMs = -1;
    private bool _poisePulseIsRisk;
    private int _lastBank = -1;
    private int _bankSwitchPulseMs = -1;
    private PlayerHudWeaponForm? _weaponForm;
    private const int FormPulseMs = 180;
    private int _formPulseLeft;
    internal bool FormHighlight => _formPulseLeft > 0;
    private static readonly float[] ReadyAlpha = [1, 0.828125f, 0.671875f, 0.5f, 0.328125f, 0.171875f, 0, 0];
    private long _epoch;
    private PlayerHudVitals? _lastDeckVitals;
    private bool _criticalHp;
    private static bool SameDeckVitals(PlayerHudVitals a,PlayerHudVitals b) =>
        a.Name==b.Name && a.Level==b.Level && a.SkillPoints==b.SkillPoints &&
        a.Experience==b.Experience && a.ExperienceStart==b.ExperienceStart && a.ExperienceEnd==b.ExperienceEnd &&
        a.Poise==b.Poise && a.PoiseDetail==b.PoiseDetail && a.PoiseVisual==b.PoiseVisual &&
        a.Paused==b.Paused && (a.Hp>0)==(b.Hp>0);
    private bool _feedbackSuspended;
    private bool _lastStateSuppressed;
    private long _lastLoadoutRevision = -1;
    protected override PlayerHudGroups ConsumedGroups => PlayerHudGroups.Vitals | PlayerHudGroups.Combat
        | PlayerHudGroups.Loadout | PlayerHudGroups.Cooldowns | PlayerHudGroups.Resources | PlayerHudGroups.ColdSkills | PlayerHudGroups.Buffs;
    internal static RectangleF SkillRect(int index) => new(602.25f + index * 35.05f, 536.5f, 26, 26);
    internal static RectangleF ColdSkillRect(int index) => new(602.25f + index * 35.05f, 484.5f, 26, 26);
    internal static RectangleF DrugRect(int lane) => new(343.8f + lane * 34.9f, 537.5f, 26, 26);
    internal static RectangleF UnequipRect(int index) => new(623.4f + index * 35f, 532.3f, 10, 10);
    internal static RectangleF DrugUnequipRect(int lane) => new(DrugRect(lane).X + 21.15f, DrugRect(lane).Y - 4.2f, 10, 10);
    internal static bool IsRemovalTarget(PlayerHudTarget t) => t.Kind switch {
        "skill" when t.Slot is >= 1 and <= 12 => t.Anchor == UnequipRect(t.Slot - 1),
        "drug" when t.Slot is >= 0 and <= 7 => t.Anchor == DrugUnequipRect(t.Slot % 4), _ => false };
    internal static RectangleF TooltipAnchor(PlayerHudTarget t) => t.Kind switch {
        "skill" when t.Slot is >= 1 and <= 12 => SkillRect(t.Slot - 1),
        "drug" when t.Slot is >= 0 and <= 7 => DrugRect(t.Slot % 4), _ => t.Anchor };
    internal static readonly RectangleF SwitchRect = new(308.9f, 537.5f, 26, 26);
    // The first authored header stripe doubles as the read-only details entry.
    internal static readonly RectangleF DetailsFace = new(947.3f, 518.05f, 19.65f, 7.7f);
    internal static readonly PointF[] DetailsOutline = [new(947.3f,518.05f),new(957.7f,518.05f),new(966.95f,525.75f),new(956.5f,525.75f)];
    internal static readonly RectangleF DetailsRect = new(945.3f, 515.05f, 23.65f, 13.7f);
    internal static RectangleF HotkeyRect(RectangleF slot) => new(slot.X+1,slot.Bottom-9.5f,slot.Width-2,9);
    internal static RectangleF CooldownTextRect(RectangleF slot) => new(slot.X+1f,slot.Y+4.0f,slot.Width-2f,9.5f);
    internal static RectangleF CooldownTrackRect(RectangleF slot) => new(slot.X+2,slot.Bottom-12,slot.Width-4,2);
    // Keep the count inside the icon and clear of the removal cross, including its shadow.
    internal static RectangleF CountRect(RectangleF slot) => new(slot.X+1,slot.Y+1,19,10);
    internal static readonly RectangleF WeaponRect = new(560.55f, 536.8f, 26, 26);
    protected override RectangleF LogicalBounds => VisibleColdSkills(Snapshot).Length > 0
        ? new(0, 483, 1024, 93)
        : new(0, 512, 1024, 64);

    internal Rectangle InkViewport => Viewport;
    internal bool HasColdRail => VisibleColdSkills(Snapshot).Length != 0;

    internal static PlayerHudColdSkill[] VisibleColdSkills(PlayerHudSnapshot? snapshot)
    {
        if (snapshot?.ColdSkills is not { Length: > 0 } coldSkills) return Array.Empty<PlayerHudColdSkill>();
        return coldSkills;
    }
    public override bool WantsAnimationTick => Visible && Snapshot is { } s &&
        (s.Vitals.Hp > 0 && !s.Vitals.Paused && (FormHighlight || _denial.Active || Array.Exists(_readyFlash, t => t >= 0 && t < 180))
        || Array.Exists(_readyFlash, time => time >= 0 && time < 180)
        || (_poisePulseMs >= 0 && _poisePulseMs < PoisePulseDurationMs)
        || (_bankSwitchPulseMs >= 0 && _bankSwitchPulseMs < BankSwitchPulseDurationMs));

    internal PlayerHudBottomWidget(Control anchor, PlayerHudController controller, string iconsRoot) : base(anchor, controller)
    {
        _icons = new PlayerHudIconCache(iconsRoot);
        Array.Fill(_readyFlash, -1);
        if (Snapshot!=null) OnStateChanged();
    }

    protected override void OnStateChanged()
    {
        var groups = Controller.State.NotifyingGroups & ConsumedGroups;
        bool samePresentation = Snapshot?.Epoch == _epoch && Suppressed == _lastStateSuppressed;
        _lastStateSuppressed = Suppressed;
        var vitals=Snapshot?.Vitals;
        if (groups==PlayerHudGroups.Vitals && samePresentation && vitals!=null && _lastDeckVitals is {} previous &&
            SameDeckVitals(previous,vitals) && PlayerHudMotionSettings.IsCritical(vitals,_criticalHp)==_criticalHp)
        {
            _lastDeckVitals=vitals;
            return;
        }
        _lastDeckVitals=vitals;
        if ((groups & (PlayerHudGroups.Buffs | PlayerHudGroups.Loadout)) != 0 || Snapshot?.Epoch != _epoch)
        {
            var next = SourceLights(Snapshot);
            if (samePresentation && groups == PlayerHudGroups.Buffs && next == _lights) return;
            _lights = next;
        }
        if (Snapshot?.Epoch != _epoch)
        {
            _epoch = Snapshot?.Epoch ?? 0;
            _resourceHintClock = 0;
            _criticalHp = false; _feedbackSuspended = true;
            _lastCooldowns = null;
            _lastColdSkills = null;
            _lastPoisePhase = null;
            _poisePulseMs = -1;
            _poisePulseIsRisk = false;
            _lastBank = -1;
            _weaponForm = null;
            _formPulseLeft = 0;
            _bankSwitchPulseMs = -1;
            Array.Clear(_observedAmmoCapacity);
            Array.Fill(_readyFlash, -1);
            Cancel();
        }
        _denial.Observe(Snapshot, Visible);
        if (Snapshot is { } current)
        {
            ObserveCombatAmmo(current.Combat);
            _criticalHp = PlayerHudMotionSettings.IsCritical(current.Vitals, _criticalHp);
            var suspended = current.Vitals.Paused || current.Vitals.Hp <= 0 || !Visible;
            var form = current.Combat.Form;
            // A new binding / reconnect establishes a baseline. Full packets may carry the same serial.
            if (suspended || _feedbackSuspended || form == null || _weaponForm?.Binding != form.Binding)
                _formPulseLeft = 0;
            else if (form.Serial > _weaponForm.Serial && PlayerHudMotionSettings.EventStrength > 0f)
                _formPulseLeft = FormPulseMs;
            _weaponForm = form;
            if (suspended || _feedbackSuspended || _lastBank != current.Loadout.Bank || _lastLoadoutRevision != current.Loadout.Revision)
            {
                _lastCooldowns = null; _lastColdSkills = null;
                Array.Fill(_readyFlash, -1);
                _poisePulseMs = _bankSwitchPulseMs = -1;
                _lastPoisePhase = null;
            }
            _feedbackSuspended = suspended;
            _lastLoadoutRevision = current.Loadout.Revision;
            if (_lastCooldowns != null && !suspended)
                for (var i = 0; i < 18; i++) if (!_lastCooldowns[i].Ready && current.Cooldowns[i].Ready) _readyFlash[i] = 0;
            _lastCooldowns = current.Cooldowns;

            var visibleCold = VisibleColdSkills(current);
            if (_lastColdSkills != null && !suspended)
            {
                for (var i = 0; i < Math.Min(12, visibleCold.Length); i++)
                {
                    var cur = visibleCold[i];
                    for (var j = 0; j < _lastColdSkills.Length; j++)
                    {
                        if (string.Equals(_lastColdSkills[j].Name, cur.Name, StringComparison.Ordinal))
                        {
                            if (!_lastColdSkills[j].Cooldown.Ready && cur.Cooldown.Ready) _readyFlash[18 + i] = 0;
                            break;
                        }
                    }
                }
            }
            _lastColdSkills = visibleCold;

            var poisePhase = current.Vitals.PoiseDetail?.Phase;
            if (_lastPoisePhase != null && poisePhase != null && _lastPoisePhase != poisePhase)
            {
                if (_lastPoisePhase == "buffer" && poisePhase is "stagger" or "break")
                {
                    _poisePulseMs = 0;
                    _poisePulseIsRisk = true;
                }
                else if (_lastPoisePhase is "stagger" or "break" && poisePhase == "buffer")
                {
                    _poisePulseMs = 0;
                    _poisePulseIsRisk = false;
                }
            }
            _lastPoisePhase = poisePhase;

            if (!suspended && _lastBank >= 0 && current.Loadout.Bank != _lastBank)
                _bankSwitchPulseMs = 0;
            _lastBank = current.Loadout.Bank;
        }
        if (_hover != null && !StillCurrent(_hover)) { Controller.HideTooltip(); _hover = null; }
        if (_down != null && !StillCurrent(_down)) { _down = null; _upMatches = false; }
        base.OnStateChanged();
    }
    private bool StillCurrent(PlayerHudTarget t)
    {
        var s = Snapshot; if (s == null || s.Epoch != t.Epoch || t.ConnectionGeneration != Controller.Generation || t.Paused != s.Vitals.Paused) return false;
        return t.Kind switch { "skill" or "coldSkill" => t.Revision == s.Loadout.Revision,
            "drug" or "drugCount" or "switch" => t.Revision == s.Loadout.DrugRevision && t.Bank == s.Loadout.Bank, _ => true };
    }
    public override void Tick(int deltaMs)
    {
        if (!Visible || Snapshot == null) return;
        var stepMs = Math.Max(0, deltaMs);
        // Names and idle corners are static; only event clocks advance.
        var changed = _denial.Advance(stepMs);
        if (_formPulseLeft > 0)
        {
            _formPulseLeft = Math.Max(0, _formPulseLeft - stepMs);
            changed = true;
        }
        for (var i = 0; i < _readyFlash.Length; i++)
        {
            if (_readyFlash[i] < 0 || _readyFlash[i] >= 180) continue;
            var old = _readyFlash[i] * 3 / 100;
            _readyFlash[i] += stepMs;
            changed |= _readyFlash[i] * 3 / 100 != old;
        }
        if (_poisePulseMs >= 0 && _poisePulseMs < PoisePulseDurationMs)
        {
            var oldPulse = _poisePulseMs * 3 / 100;
            _poisePulseMs += stepMs;
            changed |= _poisePulseMs * 3 / 100 != oldPulse || _poisePulseMs >= PoisePulseDurationMs;
        }
        if (_bankSwitchPulseMs >= 0 && _bankSwitchPulseMs < BankSwitchPulseDurationMs)
        {
            var oldBankPulse = _bankSwitchPulseMs * 3 / 100;
            _bankSwitchPulseMs += stepMs;
            changed |= _bankSwitchPulseMs * 3 / 100 != oldBankPulse || _bankSwitchPulseMs >= BankSwitchPulseDurationMs;
        }
        if (changed) base.OnStateChanged();
    }
    private void PaintStaticChassis(Graphics g)
    {
        float sx, sy, tx, ty;
        using (var transform = g.Transform)
        {
            var e = transform.Elements;
            sx = e[0]; sy = e[3]; tx = e[4]; ty = e[5];
        }
        if (sx <= 0.01f || sy <= 0.01f) return;
        float ox = tx, oy = 512f * sy + ty;
        int leftPx = (int)Math.Floor(ox), topPx = (int)Math.Floor(oy);
        float dx = ox - leftPx, dy = oy - topPx;
        int w = Math.Max(1, (int)Math.Ceiling(1024f * sx + dx));
        int h = Math.Max(1, (int)Math.Ceiling(64f * sy + dy));
        var key = (w, h, sx, sy, dx, dy);
        if (_staticChassis == null || _staticChassisKey != key)
        {
            var baked = new Bitmap(w, h, PixelFormat.Format32bppPArgb);
            using (var local = Graphics.FromImage(baked))
            {
                local.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
                local.SmoothingMode = g.SmoothingMode;
                local.TranslateTransform(dx, dy - 512f * sy);
                local.ScaleTransform(sx, sy);

                var panel = local.Save();
                local.SetClip(RectangleF.FromLTRB(298.5f, PlayerHudResourceLayout.DeckTop, 1024, 576), CombineMode.Intersect);
                DrawArt(local, "bottom-panel", 49.7f, 568.45f, 0.8472137451f, 0.8472137451f);
                local.Restore(panel);
                _deck.Paint(local, Scale);

                var levelTransform = local.Save();
                local.TranslateTransform(PlayerHudResourceLayout.LevelOffsetX, 0);
                using (var levelBase = new SolidBrush(Color.FromArgb(21, 24, 25)))
                    local.FillPolygon(levelBase, [new PointF(4, PlayerHudResourceLayout.LevelTop), new PointF(74, PlayerHudResourceLayout.LevelTop), new PointF(84, 570.5f), new PointF(4, 570.5f)]);
                using (var edge = new Pen(Color.FromArgb(75, 79, 80), 0.6f))
                    local.DrawLines(edge, [new PointF(6, 554), new PointF(73, 554), new PointF(79, 560)]);
                DrawSizedArt(local, "level-label", new RectangleF(12, 553.2f, 20.65f, 16.8f));
                local.Restore(levelTransform);

                using (var label = new SolidBrush(Color.FromArgb(131, 143, 145)))
                    local.DrawString("EXP", _experienceLabel, label, 91.5f, 561.8f, StringFormat.GenericTypographic);

                var skillBay = local.Save();
                local.SetClip(RectangleF.FromLTRB(592, 529.5f, 1024, 571.0f), CombineMode.Intersect);
                DrawArt(local, "skill-panel", 592.9f, 528.9f);
                local.Restore(skillBay);
                DrawSizedArt(local, "skill-label", new RectangleF(598.8f, 514.2f, 35.24f, 11.94f));
                using (var spInk = new SolidBrush(Color.FromArgb(173, 182, 184)))
                    local.DrawString("SP", _spLabel, spInk, 648.5f, 515.8f, StringFormat.GenericTypographic);
                DrawArt(local, "drug-panel", 301.4f, 544.0f);

                // Static recessed EXP rail track & top rim (dynamic fill + ticks draw over this)
                using (var xpBg = new SolidBrush(Color.FromArgb(238, 12, 15, 17)))
                    local.FillRectangle(xpBg, 5f, 571.4f, 1014f, 3.8f);
                using (var xpRim = new Pen(Color.FromArgb(66, 196, 206, 210), 0.6f))
                    local.DrawLine(xpRim, 5f, 571.4f, 1019f, 571.4f);

                DrawArt(local, "name-background", 342.35f, 514.65f);
                DrawNameGrid(local);

                // Static base trays and '+' marks for all 12 skills, 4 drugs and the bank switch slot
                using var authoredPlus = new SolidBrush(Color.FromArgb(229, 229, 229));
                for (var i = 0; i < 12; i++)
                {
                    var r = SkillRect(i);
                    DrawArt(local, "slot", r.X + 13, r.Y + 13.1f);
                    local.DrawString("+", _slotMark, authoredPlus, r.X + 8.7f, r.Y + 4.3f);
                }
                for (var i = 0; i < 4; i++)
                {
                    var r = DrugRect(i);
                    DrawArt(local, "slot", r.X + 13, r.Y + 13.1f);
                    local.DrawString("+", _slotMark, authoredPlus, r.X + 8.7f, r.Y + 4.3f);
                }
                DrawArt(local, "slot", SwitchRect.X + 13, SwitchRect.Y + 13.1f);
            }
            _staticChassis?.Dispose();
            _staticChassis = baked;
            _staticChassisKey = key;
        }
        var saved = g.Save();
        g.ResetTransform();
        try { g.DrawImageUnscaled(_staticChassis, leftPx, topPx); }
        finally { g.Restore(saved); }
    }

    protected override void PaintLogical(Graphics g)
    {
        var s = Snapshot!; var v = s.Vitals;
        var muted = Color.FromArgb(204, 204, 204);
        using var dim = new SolidBrush(muted);
        using var poise = new SolidBrush(PlayerHudResourceStyle.Poise);

        PaintStaticChassis(g);

        var poiseState = PlayerHudResourceStyle.PoiseStateLabel(v.PoiseDetail);
        var poiseBar = PlayerHudResourceLayout.PoiseBar;
        if (poiseState.Length == 0) poiseState = "韧性";
        g.DrawString(poiseState,_poiseLabel,poise,poiseBar.Right+4,poiseBar.Top-2,StringFormat.GenericTypographic);
        var poiseFlags=PlayerHudPoisePainter.Flags(v);
        var poiseInk=poiseFlags.Airborne || poiseFlags.Down || v.PoiseDetail?.Phase=="unavailable" ? Color.FromArgb(160,167,171) : PlayerHudResourceStyle.Poise;
        _numbers.Draw(g, Math.Floor(v.Poise * 100).ToString(CultureInfo.InvariantCulture) + "%", PlayerHudResourceLayout.PoisePercentX, poiseBar.Bottom, 11.5f, Scale, PlayerHudResourceLayout.PoisePercentWidth, poiseInk);
        PaintPoise(g, v);

        var levelTransform=g.Save();g.TranslateTransform(PlayerHudResourceLayout.LevelOffsetX,0);
        _numbers.Draw(g, v.Level.ToString(CultureInfo.InvariantCulture), 41, 569.6f, 17.5f, Scale, 37, muted);
        g.Restore(levelTransform);

        var (earned, required) = PlayerHudResourceStyle.LevelExperience(v);
        var xp = required > 0 ? Math.Clamp(earned / required, 0, 1) : 0;
        _numbers.Draw(g, PlayerHudResourceStyle.ExperiencePercent(v), 112, 569.5f, 9, Scale, 27, Color.FromArgb(174,184,186));
        _numbers.DrawRight(g, PlayerHudResourceStyle.ExperienceGaugeText(v), 293, 569.5f, 9.2f, Scale, 152, Color.FromArgb(162,173,175));

        _numbers.DrawRight(g,Number(v.SkillPoints),731.5f,525.2f,13.2f,Scale,62f,
            v.SkillPoints>0?Color.FromArgb(245,248,246):Color.FromArgb(152,162,164));
        PaintDetailsEntry(g);

        // Unified full-width bottom experience rail fill + micro-ticks (track baked in _staticChassis)
        const float xpLeft = 5f, xpTop = 571.4f, xpWidth = 1014f, xpHeight = 3.8f;
        var xpTrack = new RectangleF(xpLeft, xpTop, xpWidth, xpHeight);
        float xpFillW = (float)(xpWidth * xp);
        if (xpFillW > 0.5f)
        {
            using var xpBrush = new LinearGradientBrush(xpTrack,
                Color.FromArgb(246, 224, 234, 238), Color.FromArgb(246, 152, 166, 172), LinearGradientMode.Vertical);
            g.FillRectangle(xpBrush, xpLeft, xpTop + 0.35f, xpFillW, xpHeight - 0.7f);
            if (xp < 0.998)
            {
                using var tipBrush = new SolidBrush(Color.FromArgb(238, 245, 252, 255));
                g.FillRectangle(tipBrush, Math.Max(xpLeft, xpLeft + xpFillW - 1.4f), xpTop + 0.35f, 1.4f, xpHeight - 0.7f);
            }
        }
        using (var xpTick = new Pen(Color.FromArgb(115, 8, 10, 12), 0.75f))
        {
            for (int seg = 1; seg < 10; seg++)
            {
                float tx = xpLeft + xpWidth * (seg * 0.1f);
                g.DrawLine(xpTick, tx, xpTop + 0.35f, tx, xpTop + xpHeight - 0.35f);
            }
        }

        // Keep the name still during combat; the full name is available in resource details.
        var saved = g.Save();
        g.SetClip(new RectangleF(342.35f, 514.85f, 134, 16), CombineMode.Intersect);
        g.DrawString(v.Name, _nameFont, dim, new RectangleF(346.05f,516.15f,NameVisibleWidth,14), _nameFormat);
        g.Restore(saved);

        var visibleCold = VisibleColdSkills(s);
        if (visibleCold.Length > 0)
        {
            using var bed = new SolidBrush(Color.FromArgb(31,37,39));
            using var rail = new Pen(Color.FromArgb(112,133,139,139),.75f);
            PointF[] tabs=[new(588,484.5f),new(599,484.5f),new(599,510.5f),new(585.5f,510.5f),new(585.5f,487)];
            g.FillPolygon(bed,tabs);g.DrawPolygon(rail,tabs);
            g.DrawLine(rail,587.25f,487,587.25f,508);
            g.DrawString("搓",_small,dim,589.2f,487.2f,StringFormat.GenericTypographic);
            g.DrawString("招",_small,dim,589.2f,497.6f,StringFormat.GenericTypographic);
        }
        for (var i = 0; i < Math.Min(12, visibleCold.Length); i++)
        {
            var cold = visibleCold[i];
            DrawSlot(g, ColdSkillRect(i), cold.Icon, cold.Key,
                "",
                cold.Cooldown, "coldSkill", i + 1, -1, cold.Blocked);
        }

        for (var i = 0; i < 12; i++)
        {
            var skill = s.Loadout.Skills[i];
            DrawSlot(g, SkillRect(i), skill.Equipped ? skill.Icon : "", skill.Hotkey,
                "", s.Cooldowns[i + 1], "skill", i + 1, skipStaticSlotBg: true);
            if (skill.Equipped) DrawUnequip(g, UnequipRect(i), "skill", i + 1);
        }
        for (var i = 0; i < 4; i++)
        {
            var drug = s.Loadout.Drugs[i];
            DrawSlot(g, DrugRect(i), drug.Count > 0 ? drug.Icon : "", drug.Hotkey,
                drug.Count > 0 ? Number(drug.Count) : "", s.Cooldowns[i + 13], "drug", drug.Slot, skipStaticSlotBg: true);
            if (drug.Count > 0) DrawUnequip(g, DrugUnequipRect(i), "drug", drug.Slot);
        }
        DrawSlot(g, SwitchRect, "", s.Loadout.SwitchKey, "", s.Cooldowns[17], "switch", 0, s.Loadout.Bank, skipStaticSlotBg: true);
        PaintCombat(g, s.Combat);
        PaintCoating(g, s.Combat.Deck);
        if (HasWeaponSlot(s.Combat))
        {
            DrawSlot(g, WeaponRect, "", s.Combat.WeaponKey, "", s.Cooldowns[0], "weapon", 0);
        }
    }

    private static GraphicsPath CreatePoiseCells()
    {
        var path=new GraphicsPath(FillMode.Winding);
        foreach(var cell in PlayerHudBarArtData.Cells) path.AddPolygon(cell);
        return path;
    }

    private void DrawUnequip(Graphics g, RectangleF face, string kind, int slot)
    {
        using var shadow = new SolidBrush(Color.FromArgb(235, 8, 11, 12));
        g.FillEllipse(shadow, face);
        var hover = _hover?.Kind == kind && _hover.Slot == slot && _hover.Anchor == face;
        using var pen = new Pen(hover ? Color.FromArgb(255,176,135) : Color.FromArgb(173,180,181), 1.2f);
        g.DrawLine(pen,face.Left+3,face.Top+3,face.Right-3,face.Bottom-3);
        g.DrawLine(pen,face.Right-3,face.Top+3,face.Left+3,face.Bottom-3);
    }

    private void PaintDetailsEntry(Graphics g)
    {
        var saved=g.Save();g.SmoothingMode=SmoothingMode.AntiAlias;
        if (_hover?.Kind == "resources")
        {
            using var highlight=new SolidBrush(Color.White);
            g.FillPolygon(highlight,DetailsOutline);
        }
        var x=DetailsFace.Left+DetailsFace.Width/2;var y=DetailsFace.Top+DetailsFace.Height/2;
        using var ink=new SolidBrush(Color.FromArgb(15,19,20));
        using var ring=new Pen(ink,0.65f);
        g.DrawEllipse(ring,x-2.95f,y-2.95f,5.9f,5.9f);
        g.FillEllipse(ink,x-0.425f,y-1.8f,0.85f,0.85f);
        g.FillRectangle(ink,x-0.4f,y-0.4f,0.8f,2.1f);
        g.FillRectangle(ink,x-0.8f,y+1.3f,1.6f,0.5f);
        g.Restore(saved);
    }

    private void PaintPoise(Graphics g, PlayerHudVitals value)
    {
        var pulse = _poisePulseMs >= 0 && _poisePulseMs < PoisePulseDurationMs
            ? 1f - (float)_poisePulseMs / PoisePulseDurationMs
            : 0f;
        PlayerHudPoisePainter.Paint(g, value, _poiseCells, pulse * PlayerHudMotionSettings.EventStrength * (_criticalHp && !_poisePulseIsRisk ? 0.2f : 1f), _poisePulseIsRisk);
    }

    private static bool HasWeaponSlot(PlayerHudCombat combat) => combat.WeaponVisible && combat.Mode is not ("" or "双枪" or "长枪副武器");
    private void DrawNameGrid(Graphics g)
    {
        var saved = g.Save();
        g.SetClip(new RectangleF(341, 514.8f, 138, 16), CombineMode.Intersect);
        DrawArt(g, "name-grid", 407.45f, 527.2f, 1.3478241f, 1);
        g.Restore(saved);
    }
    private void DrawSizedArt(Graphics g, string id, RectangleF rectangle)
    {
        var image = _art.Get(id, (int)Math.Ceiling(rectangle.Width * Scale), (int)Math.Ceiling(rectangle.Height * Scale));
        g.DrawImage(image, rectangle);
    }
    private void DrawArt(Graphics g, string id, float x, float y, float scaleX = 1, float scaleY = 1)
    {
        var b = PlayerHudArtData.Bounds(id);
        DrawSizedArt(g, id, new RectangleF(x + b.X * scaleX, y + b.Y * scaleY, b.Width * scaleX, b.Height * scaleY));
    }
    private void DrawAmmo(Graphics g, string raw, Brush ink, RectangleF bounds, bool centered)
    {
        using var format=new StringFormat(StringFormat.GenericTypographic) { Alignment=centered?StringAlignment.Center:StringAlignment.Near,
            FormatFlags=StringFormatFlags.NoWrap, Trimming=StringTrimming.EllipsisCharacter };
        float Measure(string text)=>g.MeasureString(text,_nameFont,new SizeF(10000,1000),StringFormat.GenericTypographic).Width;
        var text=PlayerHudNumberFormat.FitText(raw,Measure,bounds.Width-2);
        var saved=g.Save();g.SetClip(bounds,CombineMode.Intersect);
        g.DrawString(text,_nameFont,ink,bounds,format);g.Restore(saved);
    }

    private void DrawRawText(Graphics g, string text, Brush ink, RectangleF bounds)
    {
        var saved = g.Save();
        g.SetClip(bounds, CombineMode.Intersect);
        g.DrawString(text, _nameFont, ink, bounds, _rawTextFormat);
        g.Restore(saved);
    }

    // Only the primary round icon yields space. The chamber bar, reserve, weapon key and second row keep their slots.
    private float PaintLoadedPrefix(Graphics g, PlayerHudWeaponForm? form, float left, float top, Color ammoColor)
    {
        if (form == null)
        {
            PlayerHudAmmoPainter.PaintBulletIcon(g, left, top + PlayerHudAmmoPainter.IconOffsetY, Scale, ammoColor);
            return left + PlayerHudAmmoPainter.IconWidth + PlayerHudAmmoPainter.IconToNumberGap;
        }
        float strength = _formPulseLeft / (float)FormPulseMs * PlayerHudMotionSettings.EventStrength;
        var color = strength > 0.25f ? NativeHudTheme.AnchorAmber : NativeHudTheme.AnchorCyan;
        var box = new RectangleF(left - 1.5f, top + 1.5f, 24f, 12f);
        using var fill = new SolidBrush(Color.FromArgb(30 + (int)(100 * strength), color));
        using var ink = new SolidBrush(color);
        g.FillRectangle(fill, box);
        g.DrawString(form.Label, _poiseLabel, ink, new RectangleF(left, top, 24f, 15f), _rawTextFormat);
        return left + 25f;
    }

    private void PaintCombat(Graphics g, PlayerHudCombat combat)
    {
        var mode = Array.IndexOf(CombatModes, combat.Mode);
        if (mode < 0) return;
        var hasWeaponSlot = HasWeaponSlot(combat);

        if (mode is >= 3 and <= 5) PaintStance(g, combat);
        if (hasWeaponSlot || mode is 3 or 5) PaintWeaponColumn(g, hasWeaponSlot);

        float Measure(string s) => g.MeasureString(s, _nameFont, new SizeF(10000, 1000), StringFormat.GenericTypographic).Width;
        if (mode < 3)
        {
            var cardLeft = PlayerHudAmmoPainter.CardLeft;
            var cardRight = hasWeaponSlot ? PlayerHudAmmoPainter.CardRightCompact : PlayerHudAmmoPainter.CardRightFull;
            var cardWidth = cardRight - cardLeft;
            var contentLeft = cardLeft + PlayerHudAmmoPainter.ContentPadX;
            var contentRight = cardRight - PlayerHudAmmoPainter.ContentPadX;
            var barWidth = contentRight - contentLeft;
            var reserveLeft = contentLeft + PlayerHudAmmoPainter.IconWidth + PlayerHudAmmoPainter.IconToNumberGap;
            var availableNumWidth = Math.Max(20f, contentRight - reserveLeft);

            var slot = AmmoSlotIndex(combat.Mode, 0);
            var observedCap = slot >= 0 ? _observedAmmoCapacity[slot] : 0;
            var detail = combat.AmmoDetails?[0];
            var ammoColor = AmmoColor(detail, combat.Ammo[0], observedCap);
            var reserveColor = ReserveAmmoColor(combat.Ammo[1]);
            using var ammoInk = new SolidBrush(ammoColor);
            using var reserveInk = new SolidBrush(reserveColor);

            // Row 0: Primary Chamber Card (Icon + Loaded Count + Magazine Capacity Bar)
            var row0Top = PlayerHudAmmoPainter.Row0Top;
            PlayerHudAmmoPainter.PaintTacticalCard(g, new RectangleF(cardLeft, row0Top, cardWidth, PlayerHudAmmoPainter.CardHeight), Scale, ammoColor);
            var numberLeft = PaintLoadedPrefix(g, combat.Form, contentLeft, row0Top, ammoColor);
            float loadedWidth = contentRight - numberLeft;
            var capAnchor = Math.Max(detail?.Capacity ?? 0, observedCap);
            var primary = PlayerHudAmmoPainter.FormatPrimaryLoaded(AmmoValue(combat.Ammo[0]), Measure, loadedWidth, capAnchor);
            DrawRawText(g, primary.Text, ammoInk, new RectangleF(numberLeft, row0Top + PlayerHudAmmoPainter.TextOffsetY, loadedWidth + 2f, 14f));
            PlayerHudAmmoPainter.PaintMagazineBar(g, new RectangleF(contentLeft, row0Top + PlayerHudAmmoPainter.BarOffsetY, barWidth, PlayerHudAmmoPainter.BarHeight), Scale, detail, combat.Ammo[0], observedCap);

            // Row 1: Reserve Magazine Card (Vertically centered Icon + Reserve Count; no 10-slot bar to avoid confusion with magazine capacity bar)
            var row1Top = PlayerHudAmmoPainter.Row1Top;
            PlayerHudAmmoPainter.PaintTacticalCard(g, new RectangleF(cardLeft, row1Top, cardWidth, PlayerHudAmmoPainter.CardHeight), Scale, reserveColor);
            PlayerHudAmmoPainter.PaintMagazineIcon(g, contentLeft, row1Top + PlayerHudAmmoPainter.ReserveRowIconOffsetY, Scale, reserveColor);
            var reserve = PlayerHudAmmoPainter.FormatReserveWithYield(AmmoValue(combat.Ammo[1]), Measure, availableNumWidth);
            DrawRawText(g, reserve, reserveInk, new RectangleF(reserveLeft, row1Top + PlayerHudAmmoPainter.ReserveRowTextOffsetY, availableNumWidth + 2f, 14f));
        }
        else if (mode >= 6)
        {
            var cardLeft = PlayerHudAmmoPainter.CardLeft;
            var cardRight = PlayerHudAmmoPainter.CardRightFull;
            var cardWidth = cardRight - cardLeft;
            var contentLeft = cardLeft + PlayerHudAmmoPainter.ContentPadX;
            var contentRight = cardRight - PlayerHudAmmoPainter.ContentPadX;
            var barWidth = contentRight - contentLeft;

            for (var row = 0; row < 2; row++)
            {
                var cardTop = PlayerHudAmmoPainter.Row0Top + row * PlayerHudAmmoPainter.RowStep;
                var iconY = cardTop + PlayerHudAmmoPainter.IconOffsetY;
                var textY = cardTop + PlayerHudAmmoPainter.TextOffsetY;
                var loadedText = combat.Ammo[row * 2];
                var magText = combat.Ammo[row * 2 + 1];
                var slot = AmmoSlotIndex(combat.Mode, row);
                var observedCap = slot >= 0 ? _observedAmmoCapacity[slot] : 0;
                var detail = combat.AmmoDetails?[row];
                var ammoColor = AmmoColor(detail, loadedText, observedCap);
                var reserveColor = ReserveAmmoColor(magText);
                using var ammoInk = new SolidBrush(ammoColor);
                using var reserveInk = new SolidBrush(reserveColor);

                PlayerHudAmmoPainter.PaintTacticalCard(g, new RectangleF(cardLeft, cardTop, cardWidth, PlayerHudAmmoPainter.CardHeight), Scale, ammoColor);
                var primaryNumX = PaintLoadedPrefix(g, row == 0 ? combat.Form : null, contentLeft, cardTop, ammoColor);

                var capAnchor = Math.Max(detail?.Capacity ?? 0, observedCap);
                var primary = PlayerHudAmmoPainter.FormatPrimaryLoaded(AmmoValue(loadedText), Measure, 36f, capAnchor);
                DrawRawText(g, primary.Text, ammoInk, new RectangleF(primaryNumX, textY, primary.ReservedWidth + 2f, 14f));

                var idealReserve = PlayerHudAmmoPainter.FormatReserveWithYield(AmmoValue(magText), Measure, 34f);
                var magIconX = PlayerHudAmmoPainter.ResolveDualMagazineIconX(
                    primaryNumX, contentRight, primary.ReservedWidth, Measure(idealReserve), PlayerHudAmmoPainter.DefaultDualSplitX);
                var dividerX = magIconX - PlayerHudAmmoPainter.DividerToIconGap;
                PlayerHudAmmoPainter.PaintZoneDivider(g, dividerX, iconY + 1.0f, PlayerHudAmmoPainter.IconHeight - 2.0f, Scale);
                PlayerHudAmmoPainter.PaintMagazineIcon(g, magIconX, iconY, Scale, reserveColor);

                var reserveNumX = magIconX + PlayerHudAmmoPainter.IconWidth + PlayerHudAmmoPainter.IconToNumberGap;
                var remainingWidth = Math.Max(14f, contentRight - reserveNumX);
                var reserve = PlayerHudAmmoPainter.FormatReserveWithYield(AmmoValue(magText), Measure, remainingWidth);
                DrawRawText(g, reserve, reserveInk, new RectangleF(reserveNumX, textY, remainingWidth + 2f, 14f));

                PlayerHudAmmoPainter.PaintMagazineBar(g, new RectangleF(contentLeft, cardTop + PlayerHudAmmoPainter.BarOffsetY, barWidth, PlayerHudAmmoPainter.BarHeight), Scale, detail, loadedText, observedCap);
            }
        }
    }

    private static int AmmoSlotIndex(string mode, int row) => (mode, row) switch
    {
        ("手枪", 0) or ("双枪", 0) => 0,
        ("手枪2", 0) or ("双枪", 1) => 1,
        ("长枪", 0) or ("长枪副武器", 0) => 2,
        ("长枪副武器", 1) => 3,
        ("手雷", _) => 4,
        _ => -1
    };

    private void ObserveCombatAmmo(PlayerHudCombat combat)
    {
        if (combat.Mode == "手雷")
        {
            if (TryParseAmmoCount(combat.Ammo[1], out var grenades) && grenades > _observedAmmoCapacity[4])
                _observedAmmoCapacity[4] = grenades;
            return;
        }
        var rows = combat.Mode is "双枪" or "长枪副武器" ? 2 : (combat.Mode is "手枪" or "手枪2" or "长枪" ? 1 : 0);
        for (var row = 0; row < rows; row++)
        {
            var slot = AmmoSlotIndex(combat.Mode, row);
            if (slot < 0) continue;
            if (combat.AmmoDetails?[row] is { Capacity: > 0 } detail)
                _observedAmmoCapacity[slot] = Math.Max(_observedAmmoCapacity[slot], detail.Capacity);
            if (TryParseAmmoCount(combat.Ammo[row * 2], out var loaded) && loaded > _observedAmmoCapacity[slot])
                _observedAmmoCapacity[slot] = loaded;
        }
    }

    private static bool TryParseAmmoCount(string raw, out int count) =>
        PlayerHudAmmoPainter.TryParseAmmoCount(raw, out count);

    internal static Color AmmoColor(
        PlayerHudAmmoDetail? detail,
        string loadedText = "",
        int observedCapacity = 0) =>
        PlayerHudAmmoPainter.AmmoColor(detail, loadedText, observedCapacity);

    internal static Color ReserveAmmoColor(string magText) =>
        PlayerHudAmmoPainter.ReserveAmmoColor(magText);

    private void DrawBankDots(Graphics g, int bank)
    {
        PaintBankMatrix(g, bank);
    }
    private void DrawSlot(Graphics g, RectangleF r, string icon, string key, string badge, PlayerHudCooldown cooldown, string kind, int slot, int bank = -1, bool blockedOverride = false, bool skipStaticSlotBg = false)
    {
        if (!g.IsVisible(RectangleF.Inflate(r, 4f, 4f))) return;
        if (kind == "coldSkill")
        {
            using var fill=new SolidBrush(Color.FromArgb(238,14,18,20));
            using var border=new Pen(Color.FromArgb(130,58,66,68),.7f);
            g.FillRectangle(fill,r.X+.5f,r.Y+.5f,r.Width-1,r.Height-1);
            g.DrawRectangle(border,r.X+.5f,r.Y+.5f,r.Width-1,r.Height-1);
        }
        else if (kind != "weapon" && !skipStaticSlotBg) DrawArt(g, "slot", r.X + 13, r.Y + 13.1f);
        if (!skipStaticSlotBg && kind is "skill" or "drug")
        {
            using var authoredPlus = new SolidBrush(Color.FromArgb(229, 229, 229));
            g.DrawString("+", _slotMark, authoredPlus, r.X + 8.7f, r.Y + 4.3f);
        }
        var pixels = (int)Math.Ceiling(24 * Scale);
        var bitmap = kind == "weapon" && Snapshot is { } snapshot
            ? _icons.GetWeapon(snapshot.Combat.WeaponIconKey, snapshot.Combat.WeaponItemIconKey, pixels)
            : _icons.Get(icon, pixels);
        if (bitmap != null && kind != "weapon")
        {
            if (kind == "coldSkill")
                g.DrawImage(bitmap, Rectangle.Round(new RectangleF(r.X+1,r.Y+1,r.Width-2,r.Height-2)),0,0,bitmap.Width,bitmap.Height,GraphicsUnit.Pixel,_quietCold);
            else g.DrawImage(bitmap, r.X + 1, r.Y + 1, r.Width - 2, r.Height - 2);
        }
        if (kind == "coldSkill") NativeHudTheme.DrawSlotBrackets(g,r,Color.FromArgb(178,170,178,176),4.8f,1);
        else if (kind != "weapon") DrawArt(g, "slot-detail", r.X + 13, r.Y + 13.1f);
        // All authored foreground belongs below cooldown feedback, including non-bitmap controls.
        if (kind == "switch") DrawBankDots(g, bank);
        else if (kind == "weapon")
        {
            DrawArt(g, "weapon", 573.55f, 549.8f);
            if (bitmap != null)
            {
                // Keep the authored frame/title, replacing only the inner symbol with a readable badge backplate.
                var inner = new RectangleF(r.X + 1, r.Y + 1, r.Width - 2, r.Height - 2);
                using var backplate = new LinearGradientBrush(inner, Color.FromArgb(84, 96, 102), Color.FromArgb(46, 54, 58), LinearGradientMode.Vertical);
                g.FillRectangle(backplate, inner);
                using var innerRim = new Pen(Color.FromArgb(105, 188, 204, 210), 0.7f);
                g.DrawRectangle(innerRim, inner.X + 0.35f, inner.Y + 0.35f, inner.Width - 0.7f, inner.Height - 0.7f);
                g.DrawImage(bitmap, inner);
            }
        }
        if (kind == "drug" && cooldown.Ready && _hover?.Kind == kind && _hover.Slot == slot)
            DrawArt(g, "drug-hover", r.X + 13, r.Y + 13);
        if (!cooldown.Ready)
        {
            var shadeHeight = (float)((r.Height - 2) * (1 - cooldown.Fraction));
            using var shade = new SolidBrush(Color.FromArgb(165, 5, 10, 15));
            g.FillRectangle(shade, r.X + 1, r.Y + 1, r.Width - 2, shadeHeight);
            if (kind is "skill" or "coldSkill" or "drug" or "weapon" && shadeHeight > 1.2f && shadeHeight < r.Height - 3.2f)
            {
                using var horizon = new Pen(Color.FromArgb(170, 241, 201, 112), 0.9f);
                var hy = r.Y + 1 + shadeHeight;
                g.DrawLine(horizon, r.X + 1.5f, hy, r.Right - 1.5f, hy);
            }
        }
        var cooldownIndex = kind == "weapon" ? 0 : kind == "skill" ? slot : kind == "switch" ? 17 : kind == "coldSkill" ? 17 + slot : 13 + slot % 4;
        var flashFrame = _readyFlash[cooldownIndex] is < 0 or >= 180 ? 7 : _readyFlash[cooldownIndex] * 6 / 180;
        var resourceHint = kind == "coldSkill"
            ? new PlayerHudResourceHint(blockedOverride ? "blocked" : "ready", blockedOverride ? "mp" : "")
            : PlayerHudResourceHintPainter.Hint(Snapshot, kind, slot);
        if (resourceHint.State != "blocked" && cooldown.Ready && flashFrame < 7 && ReadyAlpha[flashFrame] > 0)
        {
            var activeFlashes = 0;
            foreach (var age in _readyFlash) if (age >= 0 && age < 180) activeFlashes++;
            var alpha = ReadyAlpha[flashFrame] * PlayerHudMotionSettings.EventStrength
                * (_criticalHp || _poisePulseIsRisk && _poisePulseMs is >= 0 and < PoisePulseDurationMs ? 0.15f : _denial.Active ? 0.3f : 1f)
                / Math.Max(1f, MathF.Sqrt(activeFlashes));
            using var flash = new SolidBrush(Color.FromArgb((int)(32 * alpha), 220, 248, 255));
            g.FillRectangle(flash, r.X + 1f, r.Y + 1f, r.Width - 2f, r.Height - 2f);
            using var rim = new Pen(Color.FromArgb((int)(235 * alpha), 255, 255, 255), 1.2f);
            g.DrawRectangle(rim, r.X + 1.1f, r.Y + 1.1f, r.Width - 2.2f, r.Height - 2.2f);
        }
        if (kind is "drug" or "switch" && _bankSwitchPulseMs >= 0 && _bankSwitchPulseMs < BankSwitchPulseDurationMs)
        {
            var pulseAlpha = (1f - (float)_bankSwitchPulseMs / BankSwitchPulseDurationMs) * PlayerHudMotionSettings.EventStrength * (_criticalHp || _denial.Active ? 0.3f : 1f);
            using var bankHighlight = new Pen(Color.FromArgb((int)(175 * pulseAlpha), 155, 224, 233), 1f);
            g.DrawRectangle(bankHighlight, r.X + 1.2f, r.Y + 1.2f, r.Width - 2.4f, r.Height - 2.4f);
        }
        PlayerHudResourceHintPainter.PaintSlot(g, r, resourceHint, cooldown.Ready && Snapshot?.Vitals.Paused != true,
            _resourceHintClock, kind == "coldSkill" ? 0f : _denial.SlotAlpha(kind, kind == "drug" ? slot % 4 : slot));
        if (!cooldown.Ready && kind == "switch")
        {
            // Only the switch slot owns a horizontal progress strip; weapon skills use the unified vertical cooldown shade + horizon.
            using var track = new SolidBrush(Color.FromArgb(240, 15, 20, 25));
            using var progress = new SolidBrush(Color.FromArgb(241, 201, 112));
            var strip = CooldownTrackRect(r);
            g.FillRectangle(track, strip);
            g.FillRectangle(progress, strip.X, strip.Y, (float)(strip.Width * cooldown.Fraction), strip.Height);
        }
        if (badge.Length > 0)
        {
            PaintCount(g, CountRect(r), badge, slot%4);
        }
        if (cooldown.Ready && resourceHint.State == "last" && kind is "skill" or "coldSkill" or "weapon")
        {
            using var lastInk = new SolidBrush(Color.FromArgb(238,186,96));
            using var lastBg = new SolidBrush(Color.FromArgb(225,16,19,20));
            g.FillRectangle(lastBg,r.X+2,r.Y,22,10);
            g.DrawString("1次",_small,lastInk,r.X+3,r.Y);
        }
        if (cooldown.Ready && resourceHint.State == "blocked")
        {
            var reason = resourceHint.Reason switch { "mp" => "缺蓝", "item" => "缺料", "empty" => "空组", _ => "不足" };
            using var reasonInk = new SolidBrush(Color.FromArgb(236,223,197));
            using var reasonBg = new SolidBrush(Color.FromArgb(235,9,14,17));
            g.FillRectangle(reasonBg,r.X+2,r.Y+6,r.Width-4,10);
            g.DrawString(reason,_small,reasonInk,r.X+3,r.Y+5);
        }
        DrawHotkey(g, r, key, cooldown, cooldownIndex);
        if (!cooldown.Ready)
            DrawCooldownCountdown(g, r, cooldown, cooldownIndex);
        if (kind == "skill" && (_lights.Skills & 1 << (slot-1)) != 0 ||
            kind == "drug" && (_lights.VisibleDrugs & 1 << (slot%4)) != 0) PaintSourceLight(g,r);
    }
    internal void PaintCount(Graphics g, RectangleF bounds, string raw, int lane=0)
    {
        float Measure(string value) => g.MeasureString(value,_small,new SizeF(10000,1000),StringFormat.GenericTypographic).Width;
        var cached=_countCaptions[lane];
        if(cached==null || cached.Raw!=raw || cached.Available!=bounds.Width || cached.Scale!=Scale)
        {
            var fitted=PlayerHudNumberFormat.FitText(raw,Measure,bounds.Width-1);
            if(Measure(fitted)>(bounds.Width-1)/0.75f && double.TryParse(raw,NumberStyles.Float,CultureInfo.InvariantCulture,out var number) && number>=10000)
            {
                var exponent=(int)Math.Floor(Math.Log10(number));
                fitted=Math.Floor(number/Math.Pow(10,exponent)).ToString("0",CultureInfo.InvariantCulture)+"e"+exponent;
            }
            _countCaptions[lane]=cached=new(raw,bounds.Width,Scale,fitted,Measure(fitted));
        }
        var text=cached.Text;var width=cached.Width;
        var saved=g.Save();
        try
        {
            g.SetClip(bounds,CombineMode.Intersect);
            g.TranslateTransform(bounds.X,bounds.Y);
            // Four exact digits may need modest condensation; large values already use 万 / 亿.
            g.ScaleTransform(Math.Min(1,(bounds.Width-1)/Math.Max(1,width)),1);
            using var backing=new SolidBrush(Color.FromArgb(226,12,15,16));
            g.FillRectangle(backing,0,0,width+1,bounds.Height);
            using var ink=new SolidBrush(Color.FromArgb(238,238,226));
            g.DrawString(text,_small,ink,0,-1,StringFormat.GenericTypographic);
        }
        finally { g.Restore(saved); }
    }
    private static string NormalizeKeyLabel(string key) =>
        key.Equals("Spacebar", StringComparison.OrdinalIgnoreCase) || key.Equals("Space", StringComparison.OrdinalIgnoreCase) || key == " "
            ? "空格"
            : key;
    private void DrawCooldownCountdown(Graphics g, RectangleF slot, PlayerHudCooldown cooldown, int index)
    {
        var label = PlayerHudCooldownText.Format(cooldown);
        if (label.Length == 0) return;
        var cached = _countdownCaptions[index];
        if (cached?.Text != label)
        {
            cached?.Path.Dispose(); _countdownCaptions[index] = null;
            var path = new GraphicsPath();
            path.AddString(label, _hotkeyFont.FontFamily, (int)FontStyle.Bold, 9.5f, PointF.Empty, StringFormat.GenericTypographic);
            var bounds = path.GetBounds();
            if (bounds.Width <= 0 || bounds.Height <= 0) { path.Dispose(); return; }
            var scale = Math.Min(1f, Math.Min(22f / bounds.Width, 9.5f / bounds.Height));
            using var fit = new Matrix(scale, 0, 0, scale, -bounds.Left * scale, -bounds.Top * scale);
            path.Transform(fit); cached = new Caption(label, path); _countdownCaptions[index] = cached;
        }
        var r = CooldownTextRect(slot); var glyphs = cached!.Path.GetBounds(); var saved = g.Save();
        g.SetClip(r, CombineMode.Intersect); g.SmoothingMode = SmoothingMode.AntiAlias;
        using var backing = new SolidBrush(Color.FromArgb(192, 6, 9, 10));
        using var ink = new SolidBrush(Color.FromArgb(241, 201, 112));
        var left = r.Left + (r.Width - glyphs.Width) / 2f;
        var top = r.Top + (r.Height - glyphs.Height) / 2f;
        g.FillRectangle(backing, Math.Max(r.Left, left - 1.2f), Math.Max(r.Top, top - 0.8f), Math.Min(r.Width, glyphs.Width + 2.4f), Math.Min(r.Height, glyphs.Height + 1.6f));
        g.TranslateTransform(left, top);
        g.FillPath(ink, cached.Path); g.Restore(saved);
    }
    private void DrawHotkey(Graphics g, RectangleF slot, string key, PlayerHudCooldown cooldown, int index)
    {
        var label = NormalizeKeyLabel(key);
        if(label.Length==0)return;
        var cached=_captions[index];
        if(cached?.Text!=label)
        {
            cached?.Path.Dispose();_captions[index]=null;
            var path=new GraphicsPath();
            path.AddString(label,_hotkeyFont.FontFamily,(int)FontStyle.Bold,9,PointF.Empty,StringFormat.GenericTypographic);
            var bounds=path.GetBounds();
            if(bounds.Width<=0 || bounds.Height<=0) { path.Dispose();return; }
            var scale=Math.Min(1,Math.Min(22/bounds.Width,7.5f/bounds.Height));
            using var fit=new Matrix(scale,0,0,scale,-bounds.Left*scale,-bounds.Top*scale);
            path.Transform(fit);cached=new Caption(label,path);_captions[index]=cached;
        }
        var r=HotkeyRect(slot);var glyphs=cached!.Path.GetBounds();var saved=g.Save();
        g.SetClip(r,CombineMode.Intersect);g.SmoothingMode=SmoothingMode.AntiAlias;
        using var backing=new SolidBrush(Color.FromArgb(218,8,11,12));
        using var ink=new SolidBrush(cooldown.Ready?Color.FromArgb(238,239,237):Color.FromArgb(196,204,208));
        var left=r.Left+(r.Width-glyphs.Width)/2;
        g.FillRectangle(backing,left-1,r.Top,glyphs.Width+2,r.Height);
        g.TranslateTransform(left,r.Top+(r.Height-glyphs.Height)/2);
        g.FillPath(ink,cached.Path);g.Restore(saved);
    }
    private static string Number(double value) => Math.Floor(value).ToString("0", CultureInfo.InvariantCulture);
    private static string Ammo(string a, string b) => (a.Length == 0 ? "—" : a) + " / " + (b.Length == 0 ? "—" : b);
    private static string AmmoValue(string value) => value.Length == 0 ? "—" : value;

    private PlayerHudTarget? Hit(Point screen)
    {
        if (!Visible || !Controller.CanInteract || Scale <= 0 || Snapshot is not { } s) return null;
        var point = Logical(screen);
        PlayerHudTarget Target(string kind, int slot, string key, long revision, RectangleF rect) =>
            new(kind, slot, key, s.Epoch, revision, s.Loadout.Bank, rect, Controller.Generation, s.Vitals.Paused);
        if (PlayerHudResourceLayout.ShieldPlaque.Contains(point))
            return Target("resources", 0, "shield", 0, PlayerHudResourceLayout.ShieldPlaque);
        if (CoatingRect.Contains(point) && s.Combat.Deck != null) return Target("resources", 0, "coating", 0, CoatingRect);
        if (s.Combat.Mode is "空手" or "兵器" or "手雷" && s.Combat.Deck != null && StanceArea(s.Combat).Contains(point))
            return Target("resources", 0, "stance", 0, StanceArea(s.Combat));
        if (DetailsRect.Contains(point)) return Target("resources", 0, "", 0, DetailsRect);
        if (SwitchRect.Contains(point)) return Target("switch", 0, "", s.Loadout.DrugRevision, SwitchRect);
        var visibleCold = VisibleColdSkills(s);
        for (var i = 0; i < Math.Min(12, visibleCold.Length); i++)
        {
            var rect = ColdSkillRect(i);
            if (rect.Contains(point)) return Target("coldSkill", i + 1, visibleCold[i].Name, s.Loadout.Revision, rect);
        }
        for (var i = 0; i < 12; i++)
            if (s.Loadout.Skills[i].Equipped && UnequipRect(i).Contains(point)) return Target("skill", i + 1, s.Loadout.Skills[i].Key, s.Loadout.Revision, UnequipRect(i));
        for (var i = 0; i < 12; i++)
            if (s.Loadout.Skills[i].Equipped && SkillRect(i).Contains(point)) return Target("skill", i + 1, s.Loadout.Skills[i].Key, s.Loadout.Revision, SkillRect(i));
        for (var i = 0; i < 4; i++)
            if (s.Loadout.Drugs[i].Count > 0 && DrugUnequipRect(i).Contains(point)) return Target("drug",s.Loadout.Drugs[i].Slot,s.Loadout.Drugs[i].Name,s.Loadout.DrugRevision,DrugUnequipRect(i));
        for (var i = 0; i < 4; i++)
            if (s.Loadout.Drugs[i].Count > 0 && DrugRect(i).Contains(point)) return Target("drug", s.Loadout.Drugs[i].Slot, s.Loadout.Drugs[i].Name, s.Loadout.DrugRevision, DrugRect(i));
        if (HasWeaponSlot(s.Combat) && WeaponRect.Contains(point)) return Target("weapon", 0, s.Combat.WeaponName, 0, WeaponRect);
        if (s.Combat.AmmoDetails is { } details)
        {
            var dual = s.Combat.Mode is "双枪" or "长枪副武器";
            for (var i=0;i<(dual?2:1);i++)
            {
                var right = (dual || !HasWeaponSlot(s.Combat)) ? PlayerHudAmmoPainter.CardRightFull : PlayerHudAmmoPainter.CardRightCompact;
                var area = dual
                    ? new RectangleF(PlayerHudAmmoPainter.CardLeft, PlayerHudAmmoPainter.Row0Top + i * PlayerHudAmmoPainter.RowStep, right - PlayerHudAmmoPainter.CardLeft, PlayerHudAmmoPainter.CardHeight)
                    : new RectangleF(PlayerHudAmmoPainter.CardLeft, PlayerHudAmmoPainter.Row0Top, right - PlayerHudAmmoPainter.CardLeft, PlayerHudAmmoPainter.RowStep + PlayerHudAmmoPainter.CardHeight);
                if (details[i] != null && area.Contains(point)) return Target("ammo",i,"",0,area);
            }
        }
        return null;
    }
    public override bool TryHitTest(Point screenPt) => Hit(screenPt) != null;
    internal PlayerHudTarget? CapturePointerTarget(Point screenPt) => Hit(screenPt);
    public override void OnMouseEvent(MouseEventArgs e, MouseEventKind kind)
    {
        var hit = Hit(new Point(e.X, e.Y));
        if (kind is MouseEventKind.Cancel or MouseEventKind.Leave) { Cancel(); return; }
        if (kind is MouseEventKind.Move or MouseEventKind.Enter)
        {
            if (hit != _hover)
            {
                var sameTooltip = hit != null && _hover != null && hit.Kind == _hover.Kind && hit.Slot == _hover.Slot
                    && hit.Key == _hover.Key && hit.Epoch == _hover.Epoch && hit.Revision == _hover.Revision && hit.Bank == _hover.Bank;
                _hover = hit;
                if (!sameTooltip)
                {
                    Controller.HideTooltip();
                    if (hit != null) Controller.ShowTooltip(hit);
                }
                Repaint();
            }
        }
        if (e.Button != MouseButtons.Left) return;
        if (kind == MouseEventKind.Down) { _down = hit; _upMatches = false; }
        if (kind == MouseEventKind.Up) _upMatches = _down != null && _down == hit;
        if (kind == MouseEventKind.Click)
        {
            if (_upMatches && _down != null && _down == hit &&
                (_down.Kind == "switch" || IsRemovalTarget(_down))) Controller.Act(_down);
            _down = null; _upMatches = false; Repaint();
        }
    }
    private void Cancel() { _down = null; _upMatches = false; _hover = null; Controller.HideTooltip(); Repaint(); }
    public override void SetHostSuppressed(bool suppressed) { if (suppressed) { _denial.Clear(); _feedbackSuspended = true; _formPulseLeft = 0; Array.Fill(_readyFlash,-1); _poisePulseMs = _bankSwitchPulseMs = -1; Cancel(); } base.SetHostSuppressed(suppressed); }
    public override void Dispose()
    {
        _quietCold.Dispose();
        _experienceLabel.Dispose();
        foreach(var caption in _captions)caption?.Path.Dispose();Array.Clear(_captions);
        foreach(var caption in _countdownCaptions)caption?.Path.Dispose();Array.Clear(_countdownCaptions);
        _staticChassis?.Dispose(); _staticChassis = null;
        _nameFormat.Dispose();
        _rawTextFormat.Dispose();
        Cancel(); _deck.Dispose(); _icons.Dispose(); _art.Dispose(); _numbers.Dispose(); _poiseCells.Dispose(); _spLabel.Dispose(); _body.Dispose(); _small.Dispose(); _nameFont.Dispose(); _hotkeyFont.Dispose(); _poiseLabel.Dispose(); _slotMark.Dispose(); base.Dispose();
    }
}
