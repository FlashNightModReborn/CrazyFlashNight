using System;

namespace CF7Launcher.Guardian.Hud.UnitLife;

// Orthogonal display semantics: relation (faction), mission objective, and danger band.
// Separating these axes ensures danger overlays never overwrite mission identity and lets
// future #38 world bars share the same model without expanding a combinatorial style enum.
internal enum UnitRelation { Friendly, Hostile }
internal enum UnitObjective { None, Protect, Boss }
internal enum UnitDangerBand { Calm = 0, Warn = 1, Critical = 2 }

internal readonly record struct UnitSemanticIdentity(
    UnitRelation Relation,
    UnitObjective Objective,
    UnitDangerBand Danger)
{
    internal bool IsFriendly => Relation == UnitRelation.Friendly;
    internal bool IsHostile => Relation == UnitRelation.Hostile;
    internal bool IsProtect => Objective == UnitObjective.Protect;
    internal bool IsBoss => Objective == UnitObjective.Boss;
}

// Raw numbers remain available to exact readouts. Only the drawable fractions saturate.
internal readonly record struct UnitHealth(double Current, double Maximum)
{
    internal bool IsValid => double.IsFinite(Current) && double.IsFinite(Maximum) && Maximum > 0;
    internal double Ratio => IsValid ? Math.Clamp(Current / Maximum, 0, 1) : 0;
    internal double OverflowRatio => IsValid && Current > Maximum
        ? Math.Clamp((Current - Maximum) / Maximum, 0, 1) : 0;
}

// Unified presentation output shared by Focus HUD and future World head bars,
// independent of the owner, clock or layout.
internal readonly record struct UnitLifeBarVisual(
    UnitHealth Health,
    double TrailRatio,
    float LossAlpha,
    bool LossActive,
    double HealStartRatio,
    float GainAlpha,
    bool Critical,
    double ShieldRatio = 0,
    double PoiseRatio = 0,
    bool HasPoise = false,
    bool Rigid = false,
    bool Airborne = false,
    bool Down = false,
    bool Darkened = false,
    float HitFlash = 0f,
    float Alpha = 1f)
{
    internal static UnitLifeBarVisual Resting(UnitHealth health) =>
        new(health, health.Ratio, 0, false, health.Ratio, 0, false);
}
