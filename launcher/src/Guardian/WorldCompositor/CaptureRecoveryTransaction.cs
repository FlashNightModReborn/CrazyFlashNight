using System;

namespace CF7Launcher.Guardian.WorldCompositor;

// One recovery budget per continuous presentation obligation. Native Active,
// capture generation and layout revisions never retire that obligation.
// Pause/input ownership deliberately stays outside this timing authority.
internal sealed class CaptureRecoveryTransaction
{
    internal const double TimeoutMs = 10000;
    // Only a live GPU producer stalled after its first presentation may
    // start with this budget. No layout invalidation can extend a pending wait.
    internal const double StreamTimeoutMs = 20000;
    internal double BudgetMs { get; private set; } = TimeoutMs;
    internal bool Demand { get; private set; }
    internal bool Faulted { get; private set; }
    internal long Revision { get; private set; }
    internal double StartedAtMs { get; private set; } = double.NaN;
    internal bool Waiting => !double.IsNaN(StartedAtMs);
    internal double Deadline => Waiting ? StartedAtMs + BudgetMs : double.PositiveInfinity;
    internal double Elapsed(double now) => Waiting ? Math.Max(0, now - StartedAtMs) : 0;

    internal bool SetDemand(bool demand)
    {
        if (Demand == demand) return false;
        Demand = demand;
        ++Revision;
        if (!demand) StartedAtMs = double.NaN;
        return true;
    }

    internal bool Begin(double now, bool stalledStream=false)
    {
        if (!Demand || Faulted || Waiting) return false;
        if (!double.IsFinite(now)) throw new ArgumentOutOfRangeException(nameof(now));
        BudgetMs = stalledStream ? StreamTimeoutMs : TimeoutMs;
        StartedAtMs = now;
        ++Revision;
        return true;
    }

    internal void Invalidate() => ++Revision;
    internal bool IsCurrent(long revision) => Demand && !Faulted && revision == Revision;
    internal bool Expired(double now) => Waiting && now >= Deadline;

    // The deadline wins at the original deadline, even if a success arrives in that tick.
    // Only a caller that has verified the native receipt may complete the wait.
    internal bool TryComplete(long revision, double now)
    {
        if (!IsCurrent(revision) || !double.IsFinite(now) || Expired(now)) return false;
        if (Waiting) { StartedAtMs = double.NaN; ++Revision; }
        return true;
    }

    internal void Fault() { Faulted = true; ++Revision; }
    internal void Retry() { Faulted = false; StartedAtMs = double.NaN; ++Revision; }
    internal void Terminate() { Demand = false; StartedAtMs = double.NaN; ++Revision; }
}
