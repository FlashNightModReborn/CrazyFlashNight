using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Guardian
{
    internal static class CompareStatsProjection
    {
        // Mirrors InventoryPanelService's calculated equipment projection.
        private static readonly HashSet<string> Keys = new HashSet<string>(StringComparer.Ordinal)
        {
            "reqLevel", "power", "defence", "weight", "hp", "mp", "damage", "capacity",
            "interval", "criticalhit", "criticalCombined", "criticalBonus", "evasion", "accuracy", "toughness", "vampirism",
            "force", "punch", "knifepower", "gunpower", "bullet"
        };

        internal static bool IsValidOptional(JToken token, bool equipment)
        {
            if (token == null) return true;
            if (!equipment || !(token is JObject stats) || stats.Count == 0) return false;
            foreach (JProperty stat in stats.Properties())
            {
                if (!Keys.Contains(stat.Name)
                    || (stat.Value.Type != JTokenType.Integer && stat.Value.Type != JTokenType.Float))
                    return false;
                double number = (double)stat.Value;
                if (!double.IsFinite(number)
                    || (stat.Name == "reqLevel"
                        && (number < 0 || number > int.MaxValue || Math.Truncate(number) != number)))
                    return false;
            }
            return true;
        }
    }
}
