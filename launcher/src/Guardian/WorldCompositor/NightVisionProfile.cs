using System;
using System.Collections.Generic;
using System.Globalization;
using System.Xml.Linq;

namespace CF7Launcher.Guardian.WorldCompositor
{
    // Same XML node is consumed by Flash's unit tint and the native camera.
    // Mode activation remains exclusively owned by WeatherSystem/NightVisionManager.
    internal sealed class NightVisionProfile
    {
        internal static readonly NightVisionProfile None = new NightVisionProfile { Native = new float[16] };
        internal string Name, Title;
        internal float[] Native;
        internal float UnitStrength;
        internal float ShadowLift;
        // Optional monochrome phosphor ramp, flattened as [position,r,g,b]* with
        // every component in 0..1. Null keeps the authored matrix colors.
        internal double[] Phosphor;
        // Optional semantic unit separation (native unit-mask consumer). Zero keeps
        // the camera exactly as before; Feather is in logical stage pixels and the
        // white-hot floor is derived from the AS2 white-hot tint (UnitStrength*.9).
        internal float UnitSeparation, UnitFeather = DefaultUnitFeather, UnitHotFloor;
        internal const float DefaultUnitFeather = 3f;
        // Camera extras, independent of units: scene exposure key/floor (0 disables;
        // only a bright frame average lowers the camera) and device grain/vignette.
        internal float ExposureKey, ExposureFloor, Grain, Vignette;
        internal const float DefaultExposureFloor = .72f;
        internal const int UnitStyleCount = 8;
        internal bool Enabled => Native[0] == 1;
        internal bool SeparatesUnits => Enabled && UnitSeparation > 0;
        // Monochrome (phosphor) profiles discard chroma, so AS2 may tag actors with a
        // luminance-neutral chroma offset that the native mask uses inside unit volumes.
        internal bool TagsUnits => SeparatesUnits && Phosphor != null;
        internal bool HasCameraExtras => Enabled && (ExposureKey > 0 || Grain > 0 || Vignette > 0);
        // [separation, feather, chroma tag 0/1, white-hot floor, exposure key, exposure floor, grain, vignette].
        internal float[] UnitStyle()
        {
            var style = new float[UnitStyleCount];
            if (!Enabled) return style;
            if (SeparatesUnits) { style[0] = UnitSeparation; style[1] = UnitFeather; style[2] = TagsUnits ? 1 : 0; style[3] = UnitHotFloor; }
            if (ExposureKey > 0) { style[4] = ExposureKey; style[5] = ExposureFloor; }
            style[6] = Grain; style[7] = Vignette;
            return style;
        }
        internal static bool ValidUnitStyle(float[] style)
        {
            if (style == null || style.Length != UnitStyleCount) return false;
            foreach (float value in style) if (!float.IsFinite(value)) return false;
            bool extras = style[4] >= 0 && style[4] <= 1 && (style[4] == 0 ? style[5] == 0 : style[5] >= .3f && style[5] <= 1)
                && style[6] >= 0 && style[6] <= .15f && style[7] >= 0 && style[7] <= .5f;
            if (!extras) return false;
            if (style[0] == 0) return style[1] == 0 && style[2] == 0 && style[3] == 0;
            return style[0] > 0 && style[0] <= 1 && style[1] >= .5f && style[1] <= 8 && (style[2] == 0 || style[2] == 1)
                && style[3] >= 0 && style[3] <= 1;
        }
        internal static float ReadExposureFloor(XElement effects)
        {
            var node = effects?.Element("ExposureFloor");
            if (node == null) return DefaultExposureFloor;
            if (!float.TryParse(node.Value, NumberStyles.Float, CultureInfo.InvariantCulture, out float value)
                || !float.IsFinite(value) || value < .3f || value > 1)
                throw new FormatException("Invalid night vision parameter: ExposureFloor");
            return value;
        }
        internal static float ReadUnitSeparation(XElement effects)
            => ReadOptional(effects, "UnitSeparation", 1);
        internal static float ReadUnitFeather(XElement effects)
        {
            var node = effects?.Element("UnitFeather");
            if (node == null) return DefaultUnitFeather;
            if (!float.TryParse(node.Value, NumberStyles.Float, CultureInfo.InvariantCulture, out float value)
                || !float.IsFinite(value) || value < .5f || value > 8)
                throw new FormatException("Invalid night vision parameter: UnitFeather");
            return value;
        }
        // White-hot actors are tinted above UnitStrength*.9 by NightVisionUnitTint;
        // the native mask keeps only pixels near that floor inside the unit volume.
        internal static float UnitHotFloorFor(XElement effects, float unitStrength)
            => (string)effects?.Element("UnitStyle") == "whitehot" ? unitStrength * .9f : 0f;

        // Shadow lift is baked into the LUT; optional scan strength occupies the
        // previously zero native slot 15. Old XML profiles still submit zero.
        internal static float ReadShadowLift(XElement effects)
            => ReadOptional(effects, "ShadowLift", 2);
        internal static float ReadScanStrength(XElement effects)
            => ReadOptional(effects, "ScanStrength", .08f);
        // "pos:r,g,b;pos:r,g,b;..." with 2..8 stops, positions strictly ascending
        // from 0 to 1 and 8-bit channels. Malformed authoring is rejected, never guessed.
        internal static double[] ReadPhosphor(XElement effects)
        {
            var node = effects?.Element("Phosphor");
            if (node == null) return null;
            var stops = node.Value.Split(';', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
            if (stops.Length < 2 || stops.Length > 8) throw new FormatException("Invalid night vision parameter: Phosphor");
            var result = new double[stops.Length * 4];
            for (int i = 0; i < stops.Length; i++)
            {
                var pair = stops[i].Split(':');
                var rgb = pair.Length == 2 ? pair[1].Split(',') : Array.Empty<string>();
                if (rgb.Length != 3) throw new FormatException("Invalid night vision parameter: Phosphor");
                result[i * 4] = ParsePhosphor(pair[0], 1);
                for (int c = 0; c < 3; c++) result[i * 4 + 1 + c] = ParsePhosphor(rgb[c], 255) / 255.0;
            }
            if (!ValidPhosphor(result)) throw new FormatException("Invalid night vision parameter: Phosphor");
            return result;
        }
        internal static bool ValidPhosphor(double[] stops)
        {
            if (stops == null || stops.Length < 8 || stops.Length > 32 || stops.Length % 4 != 0) return false;
            foreach (double value in stops) if (!double.IsFinite(value) || value < 0 || value > 1) return false;
            if (stops[0] != 0 || stops[stops.Length - 4] != 1) return false;
            for (int i = 4; i < stops.Length; i += 4) if (stops[i] <= stops[i - 4]) return false;
            return true;
        }
        private static double ParsePhosphor(string text, double maximum)
        {
            if (!double.TryParse(text.Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out double value)
                || !double.IsFinite(value) || value < 0 || value > maximum)
                throw new FormatException("Invalid night vision parameter: Phosphor");
            return value;
        }
        private static float ReadOptional(XElement effects, string key, float maximum)
        {
            var node = effects?.Element(key);
            if (node == null) return 0;
            if (!float.TryParse(node.Value, NumberStyles.Float, CultureInfo.InvariantCulture, out float value)
                || !float.IsFinite(value) || value < 0 || value > maximum)
                throw new FormatException("Invalid night vision parameter: " + key);
            return value;
        }

        internal static Dictionary<string, NightVisionProfile> Load(string path)
        {
            var profiles = new Dictionary<string, NightVisionProfile>(StringComparer.Ordinal);
            var document = XDocument.Load(path);
            foreach (var set in document.Root.Elements("PresetSet"))
            {
                var node = set.Element("VisionEffects");
                if (node == null) continue;
                string name = (string)set.Element("name"), title = (string)node.Element("Title");
                if (string.IsNullOrWhiteSpace(name) || profiles.ContainsKey(name)
                    || (string)node.Element("Version") != "1" || string.IsNullOrWhiteSpace(title))
                    throw new FormatException("Invalid night vision profile identity");
                float Number(string key, float low, float high)
                {
                    if (!float.TryParse((string)node.Element(key), NumberStyles.Float, CultureInfo.InvariantCulture, out float value)
                        || !float.IsFinite(value) || value < low || value > high)
                        throw new FormatException("Invalid night vision parameter: " + name + "/" + key);
                    return value;
                }
                float unit = Number("UnitStrength", 0, 1);
                Number("UnitRed", 0, 1); Number("UnitGreen", 0, 1); Number("UnitBlue", 0, 1);
                profiles.Add(name, new NightVisionProfile { Name = name, Title = title, UnitStrength = unit, ShadowLift = ReadShadowLift(node), Phosphor = ReadPhosphor(node),
                    UnitSeparation = ReadUnitSeparation(node), UnitFeather = ReadUnitFeather(node), UnitHotFloor = UnitHotFloorFor(node, unit),
                    ExposureKey = ReadOptional(node, "ExposureKey", 1), ExposureFloor = ReadExposureFloor(node),
                    Grain = ReadOptional(node, "Grain", .15f), Vignette = ReadOptional(node, "Vignette", .5f), Native = new[] {
                    1f, Number("EdgeStrength",0,2), Number("EdgeWidth",.5f,3), Number("EdgeSuppression",0,1),
                    Number("EdgeHalo",0,1), Number("EdgeRadius",1,6), Number("Retention",.15f,1), Number("GlareStrength",0,2),
                    Number("EdgeRed",0,1), Number("EdgeGreen",0,1), Number("EdgeBlue",0,1), Number("GlareThreshold",.25f,8),
                    Number("GainFloor",.15f,1), Number("RecoverySeconds",.05f,2), Number("AttackSeconds",.01f,.5f), ReadScanStrength(node)
                }});
            }
            return profiles;
        }
    }
}
