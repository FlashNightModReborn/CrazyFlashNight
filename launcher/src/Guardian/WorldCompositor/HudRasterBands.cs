using System;
using System.Drawing;

namespace CF7Launcher.Guardian.WorldCompositor;

internal interface IWorldRasterBandScene
{
    bool SupportsBands { get; }
    bool TryUploadBands(IntPtr pixels, int width, int height, int stride, int x, int y, int[] bands, int mask);
}

// Local, padded widget extents, never world coordinates. A scanline belongs to
// at most one plane so premultiplied ink is never alpha blended with itself.
internal readonly record struct HudRasterBands(Rectangle Upper, Rectangle Lower)
{
    internal static HudRasterBands? Plan(Span<Rectangle> ink)
    {
        if (ink.Length < 2) return null;
        // Small bounded list. Never split through a widget, including its shadow.
        for (int i = 0; i < ink.Length; ++i)
        {
            var rect = ink[i];
            if (rect.Width <= 0 || rect.Height <= 0) return null;
            int j = i;
            while (j > 0 && ink[j-1].Top > rect.Top)
            {
                ink[j] = ink[j-1];
                --j;
            }
            ink[j] = rect;
        }
        int bottom = ink[0].Bottom, gap = 0, split = 0;
        for (int i = 1; i < ink.Length; ++i)
        {
            int space = ink[i].Top - bottom;
            if (space > gap) { gap = space; split = i; }
            bottom = Math.Max(bottom, ink[i].Bottom);
        }
        if (gap < 64) return null;
        var upper = ink[0];
        for (int i = 1; i < split; ++i) upper = Rectangle.Union(upper, ink[i]);
        var lower = ink[split];
        for (int i = split+1; i < ink.Length; ++i) lower = Rectangle.Union(lower, ink[i]);
        // Skip the extra draw for small gaps. Unsplit frames can still send patches.
        return (Area(upper) + Area(lower)) * 4 <= Area(Rectangle.Union(upper, lower)) * 3
            ? new HudRasterBands(upper, lower) : null;
    }

    internal HudRasterBands? Clip(Rectangle crop)
    {
        var top = Rectangle.Intersect(Upper,crop);
        var bottom = Rectangle.Intersect(Lower,crop);
        if (top.Width <= 0 || top.Height <= 0 || bottom.Width <= 0 || bottom.Height <= 0 ||
            top.Bottom > bottom.Top) return null;
        top.Offset(-crop.Left,-crop.Top);
        bottom.Offset(-crop.Left,-crop.Top);
        return new HudRasterBands(top,bottom);
    }

    internal int ChangedBands(Rectangle[] damage)
    {
        if (damage == null || damage.Length == 0) return 3;
        int mask = 0;
        foreach (var rect in damage)
        {
            if (rect.IntersectsWith(Upper)) mask |= 1;
            if (rect.IntersectsWith(Lower)) mask |= 2;
            if (mask == 3) break;
        }
        return mask;
    }

    private static ulong Area(Rectangle r) => (ulong)r.Width * (ulong)r.Height;
    internal ulong ByteCount(int mask) => 4 * (((mask & 1) != 0 ? Area(Upper) : 0) +
                                             ((mask & 2) != 0 ? Area(Lower) : 0));

    internal void Write(int[] xywh)
    {
        xywh[0]=Upper.X; xywh[1]=Upper.Y; xywh[2]=Upper.Width; xywh[3]=Upper.Height;
        xywh[4]=Lower.X; xywh[5]=Lower.Y; xywh[6]=Lower.Width; xywh[7]=Lower.Height;
    }
}
