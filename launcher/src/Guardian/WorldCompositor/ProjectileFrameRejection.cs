using System;
using System.Diagnostics;
using System.Globalization;
using System.Text;

namespace CF7Launcher.Guardian.WorldCompositor;

internal readonly record struct ProjectileWireError(string Reason, string Field = null,
    int? Row = null, int? Group = null, int? Unit = null, int? Step = null,
    int? Epoch = null, int? Sequence = null, int? Tick = null)
{
    internal bool Rejected => Reason != null;

    internal static bool Invalid(out ProjectileWireError error, string reason, string field = null,
        int? row = null, int? group = null, int? unit = null, int? step = null)
    {
        error = new(reason, field, row, group, unit, step);
        return false;
    }
}

internal readonly record struct ProjectileFrameRejection(string Channel, int Generation,
    long RejectionTimestamp, ProjectileWireError Error, int PayloadCharacters, string Sample)
{
    internal static ProjectileFrameRejection Capture(string channel, int generation,
        ProjectileWireError error, string payload)
    {
        long timestamp = Stopwatch.GetTimestamp();
        return new(channel, generation, timestamp, error, payload?.Length ?? 0,
            BoundedSample(payload.AsSpan(), error.Row));
    }

    private static string BoundedSample(ReadOnlySpan<char> rest, int? row)
    {
        if (rest.IsEmpty) return "";
        if (row is int index)
        {
            // The header is outside the zero-based body row count.
            for (int i = 0; i <= index; i++)
            {
                int next = rest.IndexOf(';');
                if (next < 0) return "";
                rest = rest[(next + 1)..];
            }
        }
        var sample = new StringBuilder(96);
        foreach (char ch in rest)
        {
            if (ch == ';') break;
            bool escape = char.IsControl(ch) || ch is '"' or '\\'
                || char.GetUnicodeCategory(ch) is UnicodeCategory.Format
                    or UnicodeCategory.LineSeparator or UnicodeCategory.ParagraphSeparator;
            if (sample.Length + (escape ? 6 : 1) > 96) break;
            if (escape) sample.Append("\\u").Append(((int)ch).ToString("x4", CultureInfo.InvariantCulture));
            else sample.Append(ch);
        }
        return sample.ToString();
    }
}
