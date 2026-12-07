using System;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Guardian
{
    /// <summary>
    /// 只读武器摘要的窄叶合同。数值验证不重写 weightLayers 的 JSON Token，
    /// 合成 acceptedPlan / outputReceipt 的 DeepEquals 仍区分 Integer 与 Float。
    /// </summary>
    internal static class BalanceSummaryProjection
    {
        internal const double MaxAbsWeightLayers = 1000000d;

        internal static bool IsValidWeightLayers(JToken token)
        {
            if (token == null || (token.Type != JTokenType.Integer
                && token.Type != JTokenType.Float)) return false;
            try
            {
                double value = (double)token;
                return !double.IsNaN(value) && !double.IsInfinity(value)
                    && value >= -MaxAbsWeightLayers && value <= MaxAbsWeightLayers;
            }
            catch (OverflowException) { return false; }
            catch (InvalidCastException) { return false; }
            catch (FormatException) { return false; }
        }

        internal static bool TrySanitize(JObject input, out JObject output)
        {
            output = null;
            if (input == null || input.Count != 4
                || input["state"]?.Type != JTokenType.String
                || (string)input["state"] != "confirmed"
                || !IsValidWeightLayers(input["weightLayers"])
                || !IsIntegerInRange(input["formula"], 1, 1)
                || !IsIntegerInRange(input["level"], 0, int.MaxValue)) return false;

            output = new JObject
            {
                ["state"] = "confirmed",
                ["weightLayers"] = input["weightLayers"].DeepClone(),
                ["formula"] = input["formula"].DeepClone(),
                ["level"] = input["level"].DeepClone()
            };
            return true;
        }

        private static bool IsIntegerInRange(JToken token, int minimum, int maximum)
        {
            if (token == null || token.Type != JTokenType.Integer) return false;
            // Explicit conversion also handles parsed BigInteger values; malformed or
            // out-of-range numbers must not escape response validation as exceptions.
            try
            {
                long value = (long)token;
                return value >= minimum && value <= maximum;
            }
            catch (OverflowException) { return false; }
            catch (InvalidCastException) { return false; }
            catch (FormatException) { return false; }
        }
    }
}
