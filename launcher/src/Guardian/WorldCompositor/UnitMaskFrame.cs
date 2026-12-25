using System;
using System.Globalization;

namespace CF7Launcher.Guardian.WorldCompositor
{
    // F-packet section 0x0B ("U1"): per-frame semantic unit volumes in gameworld
    // coordinates. Optional art input only; malformed packets are ignored and can
    // never enter the projectile failure path. The native side consumes a frame
    // only after the same F5/F8 identity matches the captured source tag.
    internal sealed class UnitMaskFrame
    {
        internal const int Limit = 64, Stride = 8, MaximumLength = 64 * 64 + 32;
        internal const float CoordinateLimit = 1000000f;
        internal readonly int Frame, Count;
        // [xmin,ymin,xmax,ymax,class,heat,0,0] per unit; exactly Count*Stride floats.
        internal readonly float[] Items;

        private UnitMaskFrame(int frame, int count, float[] items) { Frame = frame; Count = count; Items = items; }

        internal static bool TryParse(string payload, out UnitMaskFrame result, out string reason)
        {
            result = null;
            if (string.IsNullOrEmpty(payload) || payload.Length > MaximumLength) { reason = "length"; return false; }
            var rest = payload.AsSpan();
            if (!rest.StartsWith("U1|", StringComparison.Ordinal)) { reason = "protocol"; return false; }
            rest = rest.Slice(3);
            if (!Field(ref rest, '|', out var frameText) || !int.TryParse(frameText, NumberStyles.None, CultureInfo.InvariantCulture, out int frame)
                || frame < 0) { reason = "frame"; return false; }
            if (!Field(ref rest, '|', out var countText) || !int.TryParse(countText, NumberStyles.None, CultureInfo.InvariantCulture, out int count)
                || count < 0 || count > Limit) { reason = "count"; return false; }
            var items = new float[count * Stride];
            for (int i = 0; i < count; i++)
            {
                if (rest.IsEmpty) { reason = "missing_unit"; return false; }
                int end = rest.IndexOf(';');
                var unit = end < 0 ? rest : rest.Slice(0, end);
                rest = end < 0 ? ReadOnlySpan<char>.Empty : rest.Slice(end + 1);
                if (end >= 0 && i == count - 1) { reason = "extra_unit"; return false; }
                int at = i * Stride;
                for (int f = 0; f < 6; f++)
                {
                    bool last = f == 5;
                    int comma = unit.IndexOf(',');
                    if (last ? comma >= 0 : comma < 0) { reason = "fields"; return false; }
                    var text = last ? unit : unit.Slice(0, comma);
                    unit = last ? ReadOnlySpan<char>.Empty : unit.Slice(comma + 1);
                    if (!float.TryParse(text, NumberStyles.AllowLeadingSign | NumberStyles.AllowDecimalPoint,
                        CultureInfo.InvariantCulture, out float value) || !float.IsFinite(value)) { reason = "number"; return false; }
                    items[at + f] = value;
                }
                float x0 = items[at], y0 = items[at + 1], x1 = items[at + 2], y1 = items[at + 3];
                float kind = items[at + 4], heat = items[at + 5];
                if (Math.Abs(x0) > CoordinateLimit || Math.Abs(y0) > CoordinateLimit || Math.Abs(x1) > CoordinateLimit
                    || Math.Abs(y1) > CoordinateLimit || !(x1 > x0) || !(y1 > y0)) { reason = "bounds"; return false; }
                if (kind != MathF.Floor(kind) || kind < 0 || kind > 3) { reason = "class"; return false; }
                if (heat < 0 || heat > 1) { reason = "heat"; return false; }
            }
            if (!rest.IsEmpty) { reason = "extra_unit"; return false; }
            result = new UnitMaskFrame(frame, count, items);
            reason = null;
            return true;
        }

        private static bool Field(ref ReadOnlySpan<char> rest, char separator, out ReadOnlySpan<char> value)
        {
            int at = rest.IndexOf(separator);
            if (at <= 0) { value = default; return false; }
            value = rest.Slice(0, at);
            rest = rest.Slice(at + 1);
            return true;
        }
    }
}
