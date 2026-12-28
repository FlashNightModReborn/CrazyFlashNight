using System;
using System.Collections.Generic;

namespace CF7Launcher.Guardian.HitNumbers
{
    // 两个摘要模式共用一条轻提示。仅在新批次到达时检查既有短期事件窗，
    // 不持有第二份逐段历史，也不依赖 ExpectedBurstHitCount 这个布局提示。
    internal sealed class HitNumberMissProjection
    {
        internal const double LifetimeSeconds = 0.72;
        internal const int MaximumTargets = 64;

        private readonly List<HitNumberSegment> _latest = new();
        private readonly HashSet<(string Target, string Burst)> _candidates = new();
        private readonly HashSet<string> _shown = new(StringComparer.Ordinal);
        internal IReadOnlyList<HitNumberSegment> Items => _latest;

        internal void Clear() => _latest.Clear();

        internal void Update(IReadOnlyList<HitNumberSegment> source, int start, int firstNew, double now)
        {
            if (_latest.Count == 0)
            {
                while (firstNew < source.Count && !HitNumberPacking.IsMiss(source[firstNew].Packed)) firstNew++;
                if (firstNew == source.Count) return;
            }

            _latest.Clear();
            // AS2 同一目标、同一次 triggerDisplay 的虚拟子弹共享 burst。
            // 顺序无关，后来补到的同发有效段也会撤去该发提示，保留其他发。
            for (int i = source.Count - 1; i >= start && _candidates.Count < 256; i--)
            {
                var s = source[i];
                double age = now - s.ArrivalSeconds;
                if (age < 0 || age >= LifetimeSeconds || !HitNumberPacking.IsMiss(s.Packed)) continue;
                _candidates.Add((s.DisplayTarget, s.BurstId));
            }
            if (_candidates.Count == 0) return;
            for (int i = start; i < source.Count; i++)
            {
                var s = source[i];
                if (s.ArrivalSeconds <= now && !HitNumberPacking.IsMiss(s.Packed))
                    _candidates.Remove((s.DisplayTarget, s.BurstId));
            }

            // 同目标只取最新一次纯 MISS，连射在原位续期。按到达顺序倒序供行预算裁剪。
            for (int i = source.Count - 1; i >= start && _latest.Count < MaximumTargets; i--)
            {
                var s = source[i];
                if (!HitNumberPacking.IsMiss(s.Packed) || s.ArrivalSeconds > now || now - s.ArrivalSeconds >= LifetimeSeconds) continue;
                string target = s.DisplayTarget;
                if (_candidates.Contains((target, s.BurstId)) && _shown.Add(target)) _latest.Add(s);
            }
            _candidates.Clear();
            _shown.Clear();
        }

        internal static IReadOnlyList<HitNumberSegment> Select(IReadOnlyList<HitNumberSegment> source, int start, double now)
        {
            var projection = new HitNumberMissProjection();
            if (source != null) projection.Update(source, start, start, now);
            return projection.Items;
        }
    }
}
