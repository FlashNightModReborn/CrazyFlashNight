using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;

namespace CF7Launcher.AgentRuntime.Contracts
{
    // Opaque, closed test gestures. They are never native key names and require
    // an independently verified, candidate-only qualification composition.
    internal static class GameQualificationInput
    {
        internal const string SequencePrefix = "qseq:";
        internal const int MaximumSequenceLength = 128;

        private static readonly HashSet<string> Gestures = new HashSet<string>(
            new[] { "w", "a", "s", "d", "j", "k", "r", "1", "2", "3", "4", "5", "space",
                "shift+a", "shift+d", "a+j", "d+j", "w+j", "s+j",
                "shift+a+j", "shift+d+j", "a+r", "d+r",
                "e", "shift", "shift+e", "shift+r", "e+r", "shift+e+r",
                "a+e", "d+e", "s+a+j", "s+d+j",
                "shift+1", "e+1", "shift+e+1", "shift+2", "e+2", "shift+e+2",
                "shift+3", "e+3", "shift+e+3", "shift+4", "e+4", "shift+e+4",
                "shift+5", "e+5", "shift+e+5" }, StringComparer.Ordinal);

        private static readonly string[] CombatKeys =
        {
            "shift", "w", "a", "s", "d", "j", "k", "r", "e",
            "1", "2", "3", "4", "5", "space", "f"
        };

        internal readonly record struct KeyStep(string[] Keys, int DurationMs);

        internal static bool TryResolve(string token, out string[] keys)
        {
            keys = null;
            if (token == null || !token.StartsWith("q205:", StringComparison.Ordinal)) return false;
            string gesture = token.Substring(5);
            if (!Gestures.Contains(gesture)) return false;
            keys = gesture.Split('+');
            return true;
        }

        internal static bool IsSequenceToken(string token) =>
            token?.StartsWith(SequencePrefix, StringComparison.Ordinal) == true;

        internal static bool TryParseSequence(string token, int durationMs, out KeyStep[] steps)
        {
            steps = null;
            if (!IsSequenceToken(token) || token.Length > MaximumSequenceLength
                || durationMs is < 1 or > 2000)
                return false;

            string[] segments = token.Substring(SequencePrefix.Length).Split(';');
            if (segments.Length > 6) return false;

            var parsed = new KeyStep[segments.Length];
            int total = 0;
            for (int index = 0; index < segments.Length; index++)
            {
                string[] parts = segments[index].Split('@');
                if (parts.Length != 2 || parts[1].Any(ch => ch is < '0' or > '9')
                    || !int.TryParse(parts[1], NumberStyles.None, CultureInfo.InvariantCulture, out int ms)
                    || ms is < 1 or > 2000)
                    return false;
                total += ms;
                if (total > durationMs) return false;

                string[] keys = parts[0] == "-" ? Array.Empty<string>() : parts[0].Split('+');
                if (keys.Length > 3) return false;
                int previous = -1;
                foreach (string key in keys)
                {
                    int position = Array.IndexOf(CombatKeys, key);
                    if (position <= previous) return false;
                    previous = position;
                }
                parsed[index] = new KeyStep(keys, ms);
            }
            if (total != durationMs) return false;
            steps = parsed;
            return true;
        }
    }
}
