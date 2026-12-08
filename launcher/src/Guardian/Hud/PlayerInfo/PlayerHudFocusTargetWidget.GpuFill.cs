#nullable enable
using CF7Launcher.Guardian.Hud.UnitLife;

namespace CF7Launcher.Guardian.Hud.PlayerInfo;

internal sealed partial class PlayerHudFocusTargetWidget
{
    internal static UnitSemanticIdentity ResolveIdentity(PlayerHudFocusTarget target) =>
        target.Role switch
        {
            "boss" => new(UnitRelation.Hostile, UnitObjective.Boss, UnitDangerBand.Calm),
            "combat" => new(UnitRelation.Hostile, UnitObjective.None, UnitDangerBand.Calm),
            _ => new(UnitRelation.Friendly, UnitObjective.Protect, (UnitDangerBand)Band(target))
        };

    private static UnitLifeBarStyle FillStyle(UnitSemanticIdentity id) =>
        id.IsBoss ? UnitLifeBarStyle.Boss :
        id.IsHostile ? UnitLifeBarStyle.Hostile : UnitLifeBarStyle.Friendly;
}
