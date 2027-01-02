using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Config
{
    // Zero samples follows Quality. One requests no multisampling on a capable
    // player. Keep this request across backends, including Flash Player.
    public sealed record CustomRenderSettings(string Quality, int EffectLevel, int RequestedSamples,
        bool CasEnabled, float CasStrength, bool MotionFeedbackEnabled)
    {
        internal JObject ToJson() => new JObject {
            ["quality"] = Quality, ["effectLevel"] = EffectLevel, ["requestedSamples"] = RequestedSamples,
            ["casEnabled"] = CasEnabled, ["casStrength"] = CasStrength, ["motionFeedbackEnabled"] = MotionFeedbackEnabled
        };
        internal static bool TryParse(JToken value, out CustomRenderSettings settings)
        {
            settings = null;
            if (value is not JObject obj || obj.Count != 6
                || obj["quality"]?.Type != JTokenType.String
                || obj["effectLevel"]?.Type != JTokenType.Integer
                || obj["requestedSamples"]?.Type != JTokenType.Integer
                || obj["casEnabled"]?.Type != JTokenType.Boolean
                || obj["casStrength"]?.Type is not (JTokenType.Float or JTokenType.Integer)
                || obj["motionFeedbackEnabled"]?.Type != JTokenType.Boolean) return false;
            string quality = obj.Value<string>("quality");
            if (quality is not ("LOW" or "MEDIUM" or "HIGH")) return false;
            int level, samples;
            double strength;
            try {
                level = obj.Value<int>("effectLevel");
                samples = obj.Value<int>("requestedSamples");
                strength = obj.Value<double>("casStrength");
            } catch (Exception ex) when (ex is OverflowException or InvalidCastException or FormatException) { return false; }
            if (level < 0 || level > 2 || samples is not (0 or 1 or 2 or 4)
                || !double.IsFinite(strength) || strength < 0 || strength > 1) return false;
            settings = new CustomRenderSettings(quality, level, samples, obj.Value<bool>("casEnabled"),
                (float)strength, obj.Value<bool>("motionFeedbackEnabled"));
            return true;
        }
    }

    // Machine preference only. Runtime adoption is reported independently by the renderer.
    public sealed record PerformancePolicy(string Preset, string Mode, int MaxRenderHeight, CustomRenderSettings Custom = null)
    {
        public static PerformancePolicy Default { get; } = new("balanced", "auto", 0);
        private static readonly int[] Heights = { 0, 360, 540, 720, 900, 1080, 1440, 2160 };
        public JObject ToJson()
        {
            var obj = new JObject {
                ["preset"] = Preset, ["mode"] = Mode, ["maxRenderHeight"] = MaxRenderHeight
            };
            if (Custom != null) obj["custom"] = Custom.ToJson();
            return obj;
        }
        public static bool TryParse(JToken value, out PerformancePolicy policy)
        {
            policy = null;
            if (value is not JObject obj
                || obj["preset"]?.Type != JTokenType.String
                || obj["mode"]?.Type != JTokenType.String
                || obj["maxRenderHeight"]?.Type != JTokenType.Integer) return false;
            string preset = obj.Value<string>("preset"), mode = obj.Value<string>("mode");
            long height;
            try { height = obj.Value<long>("maxRenderHeight"); } catch { return false; }
            if (height < 0 || height > 2160 || !Heights.Contains((int)height)) return false;
            CustomRenderSettings custom = null;
            if (preset == "custom") {
                if (obj.Count != 4 || mode != "fixed" || !CustomRenderSettings.TryParse(obj["custom"], out custom)) return false;
            } else if (obj.Count != 3 || preset is not ("balanced" or "performance" or "quality")
                || mode is not ("auto" or "fixed")) return false;
            policy = new PerformancePolicy(preset, mode, (int)height, custom);
            return true;
        }
    }
}
