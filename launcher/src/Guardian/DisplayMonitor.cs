using System;
using System.Diagnostics;
using CF7Launcher.Guardian.WorldCompositor;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Guardian;

// One launcher session. Only the compositor thread reads native counters. The
// HUD and preferences endpoint consume values, never the native handle.
internal static class DisplayMonitor
{
    private static readonly object Gate = new();
    private static FpsRingBuffer _buffer;
    private static volatile bool _enabled;
    private static string _adapter;
    private static bool _reported;
    private static ulong _frames, _repeats;
    private static double? _repeatPct, _logic;
    private static int? _newGaps;
    private static int _outputWidth, _outputHeight;
    private static NativeCompositorSession.PostprocessStats? _post;
    private static PerformanceDisplayState _render;
    private static bool _resume;
    private static double _stamp = double.NaN;
    private static double? _freshHz;
    private static int? _gaps;
    private const double MaxAgeMs = 2500; // existing compositor sample runs at ~1 Hz

    internal static void Bind(FpsRingBuffer buffer)
    {
        lock (Gate) _buffer = buffer;
    }

    internal static void SetEnabled(bool enabled)
    {
        lock (Gate)
        {
            if (_enabled == enabled) return;
            ClearSample();
            _enabled = enabled;
        }
    }

    private static void ClearSample()
    {
        _stamp = double.NaN;
        _freshHz = null;
        _gaps = _newGaps = null;
        _logic = _repeatPct = null;
        _resume = false;
    }

    internal static void Reset(bool retired)
    {
        lock (Gate)
        {
            // Panel takeover suspends the world. Keep its last receipt with an
            // age, but never bridge a paused interval when collecting the next one.
            _resume = false;
            if (retired) {
                ClearSample();
                _adapter = null; _reported = false; _render = null; _post = null;
                _outputWidth = _outputHeight = 0;
            }
        }
    }

    internal static void Observe(double nowMs, string adapter, NativeCompositorSession.WorldGapStats? gap,
        NativeCompositorSession.PostprocessStats? post = null, int outputWidth = 0, int outputHeight = 0)
    {
        lock (Gate)
        {
            _adapter = string.IsNullOrWhiteSpace(adapter) ? null : adapter.Trim();
            if (gap is not { } value) { _resume = false; return; }
            _render = _buffer?.Performance;
            _post = post;
            _outputWidth = outputWidth;
            _outputHeight = outputHeight;
            if (!_enabled) return;

            // Successful Present with a different source serial. The native
            // >=100 ms counter covers completed active, unheld intervals only.
            double elapsed = nowMs - _stamp;
            bool continuous = _resume && elapsed is > 0 and <= MaxAgeMs && value.FreshWorldFrames >= _frames
                && value.RepeatPresents >= _repeats && _gaps.HasValue && value.Over100Count >= (ulong)_gaps.Value;
            double fresh = continuous ? value.FreshWorldFrames - _frames : 0;
            double repeat = continuous ? value.RepeatPresents - _repeats : 0;
            _repeatPct = fresh + repeat > 0 ? Math.Round(100d * repeat / (fresh + repeat), 1) : null;
            _freshHz = continuous ? Math.Round(fresh * 1000.0 / elapsed, 1) : null;
            _newGaps = continuous && value.Over100Count <= int.MaxValue
                ? (int)value.Over100Count - _gaps : null;
            _repeats = value.RepeatPresents;
            _logic = _buffer?.CurrentLogicHz;
            _resume = true;
            _gaps = value.Over100Count <= int.MaxValue ? (int)value.Over100Count : null;
            _frames = value.FreshWorldFrames;
            _stamp = nowMs;
            if (!_reported && _freshHz.HasValue && _adapter != null)
            {
                _reported = true;
                string renderer = Config.DevSwfBackend.Enabled ? ProcessManager.ReadPlayerRenderer() : null;
                LogManager.Log(FormattableString.Invariant(
                    $"[Graphics] adapter={_adapter} player={renderer ?? "unknown"} freshHz={_freshHz:F1} gaps100={_gaps}"));
            }
        }
    }

    internal readonly record struct Reading(double? LogicHz, double? FreshHz, int? Gaps100);

    internal static bool Enabled => _enabled;
    internal static Reading? Current => !_enabled ? null : ReadAt(Stopwatch.GetTimestamp() * 1000.0 / Stopwatch.Frequency);

    internal static Reading? ReadAt(double nowMs)
    {
        lock (Gate)
        {
            if (!_enabled) return null;
            bool recent = _resume && nowMs - _stamp is >= 0 and <= MaxAgeMs;
            return new Reading(_buffer?.CurrentLogicHz, recent ? _freshHz : null, recent ? _gaps : null);
        }
    }

    internal static JObject Snapshot()
    {
        lock (Gate)
        {
            var age = Stopwatch.GetTimestamp() * 1000d / Stopwatch.Frequency - _stamp;
            var render = _render ?? _buffer?.Performance;
            return new JObject {
                ["adapter"] = _adapter == null ? JValue.CreateNull() : new JValue(_adapter),
                ["freshHz"] = _freshHz,
                ["gaps100"] = _gaps,
                ["newGaps100"] = _newGaps,
                ["logicHz"] = _enabled ? _logic ?? _buffer?.CurrentLogicHz : null,
                ["ageSec"] = double.IsFinite(age) && age >= 0 ? Math.Round(age / 1000, 1) : (double?)null,
                ["repeatPct"] = _repeatPct,
                ["quality"] = render?.Quality,
                ["effectLevel"] = render?.Height > 0 ? render.EffectLevel : (int?)null,
                ["width"] = render?.Width > 0 ? render.Width : (int?)null,
                ["height"] = render?.Height > 0 ? render.Height : (int?)null,
                ["outputWidth"] = _outputWidth > 0 ? _outputWidth : (int?)null,
                ["outputHeight"] = _outputHeight > 0 ? _outputHeight : (int?)null,
                ["casApplied"] = _post is { } p ? p.CasEnabled != 0 : (bool?)null,
                ["casSharpness"] = _post?.AppliedSharpness,
                ["feedbackEnabled"] = _post is { } fx ? fx.FeedbackEnabled != 0 : (bool?)null
            };
        }
    }
}
