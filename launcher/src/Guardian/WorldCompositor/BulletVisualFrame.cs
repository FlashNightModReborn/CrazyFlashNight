using System;
using System.Diagnostics;
using System.Globalization;
using System.Text;
using System.Threading;
using CF7Launcher.Guardian;

namespace CF7Launcher.Guardian.WorldCompositor
{
    // F-packet section 5: complete, bounded visual snapshot. Only a negotiated
    // NativeOwned packet grants drawing; old shadow packets remain observation-only.
    internal sealed class BulletVisualFrame
    {
        internal readonly int Epoch, Frame, NormalCount, ChainCount, Overflow;
        internal readonly int SnapshotSequence, OfferId, ChainEpoch, ChainFrame;
        internal readonly bool IsQ2;
        internal readonly bool NativeOwned;
        // Same-packet semantic unit volumes (F section 0x0B), attached only by the
        // projectile dispatcher before the composed frame is published. Optional.
        internal UnitMaskFrame Units;
        private BulletVisualInstance[] _instances;
        private readonly BulletVisualInstance[] _ordinary, _chains;
        internal int InstanceCount => NormalCount + ChainCount;
        internal BulletVisualInstance[] Instances
        {
            get
            {
                var snapshot = Volatile.Read(ref _instances);
                if (snapshot != null) return snapshot;
                snapshot = new BulletVisualInstance[InstanceCount];
                Array.Copy(_ordinary, snapshot, NormalCount);
                Array.Copy(_chains, 0, snapshot, NormalCount, ChainCount);
                return Interlocked.CompareExchange(ref _instances, snapshot, null) ?? snapshot;
            }
        }
        internal BulletVisualInstance InstanceAt(int index)
        {
            if ((uint)index >= (uint)InstanceCount) throw new ArgumentOutOfRangeException(nameof(index));
            var snapshot = Volatile.Read(ref _instances);
            if (snapshot != null) return snapshot[index];
            if (_ordinary != null) return index < NormalCount ? _ordinary[index] : _chains[index - NormalCount];
            throw new InvalidOperationException("Bullet snapshot unavailable");
        }
        internal void ReadSegments(out ReadOnlySpan<BulletVisualInstance> first, out ReadOnlySpan<BulletVisualInstance> second)
        {
            var snapshot=Volatile.Read(ref _instances);
            first=snapshot ?? _ordinary;
            second=snapshot==null ? _chains : ReadOnlySpan<BulletVisualInstance>.Empty;
        }
        // Shared three-tier bullet budget: ordinary snapshot 1024 + chain
        // reservation 15360 must fit the 16384 total native bullet budget.
        internal const int OrdinaryLimit = 1024, ChainLimit = 15360, TotalLimit = 16384;
        internal static BulletVisualFrame Compose(int epoch,int frame,BulletVisualInstance[] ordinary,
            BulletVisualInstance[] chains,int chainEpoch=-1,int chainFrame=-1) {
            ordinary ??= Array.Empty<BulletVisualInstance>();
            chains ??= Array.Empty<BulletVisualInstance>();
            if(ordinary.Length+chains.Length>TotalLimit) throw new ArgumentOutOfRangeException(nameof(chains));
            var all=new BulletVisualInstance[ordinary.Length+chains.Length];
            Array.Copy(ordinary,all,ordinary.Length);Array.Copy(chains,0,all,ordinary.Length,chains.Length);
            return new BulletVisualFrame(epoch,frame,ordinary.Length,chains.Length,0,true,all,
                -1,0,false,chainEpoch,chainFrame);
        }
        // Only the dispatcher uses this path: both inputs are immutable packet-owned
        // snapshots. Public Compose still copies borrowed input arrays as before.
        internal static BulletVisualFrame ComposeOwned(BulletVisualFrame ordinary, BulletVisualInstance[] chains,
            int chainEpoch,int chainFrame)
        {
            var items = ordinary.NativeOwned ? ordinary.Instances : Array.Empty<BulletVisualInstance>();
            if (items.Length + chains.Length > TotalLimit) throw new ArgumentOutOfRangeException(nameof(chains));
            return new BulletVisualFrame(ordinary.Epoch, ordinary.Frame, items, chains,
                ordinary.SnapshotSequence, ordinary.OfferId, ordinary.IsQ2, chainEpoch, chainFrame);
        }
        private BulletVisualFrame(int epoch, int frame, BulletVisualInstance[] ordinary, BulletVisualInstance[] chains,
            int sequence = -1, int offerId = 0, bool q2 = false, int chainEpoch = -1, int chainFrame = -1)
        {
            Epoch = epoch; Frame = frame; NormalCount = ordinary.Length; ChainCount = chains.Length;
            Overflow = 0; NativeOwned = true; _ordinary = ordinary; _chains = chains;
            SnapshotSequence = sequence < 0 ? frame : sequence; OfferId = offerId; IsQ2 = q2;
            ChainEpoch = chainEpoch; ChainFrame = chainFrame;
        }
        private BulletVisualFrame(int epoch, int frame, int normal, int chain, int overflow, bool nativeOwned,
            BulletVisualInstance[] instances, int sequence = -1, int offerId = 0, bool q2 = false,
            int chainEpoch = -1, int chainFrame = -1)
        {
            Epoch = epoch; Frame = frame; NormalCount = normal; ChainCount = chain;
            Overflow = overflow; NativeOwned = nativeOwned; _instances = instances;
            SnapshotSequence = sequence < 0 ? frame : sequence; OfferId = offerId; IsQ2 = q2;
            ChainEpoch = chainEpoch; ChainFrame = chainFrame;
        }

        internal static BulletVisualFrame CreateQ2(int offerId, int epoch, int sequence, int sourceFrame,
            BulletVisualInstance[] instances) => new(epoch, sourceFrame, instances.Length, 0, 0, true, instances, sequence, offerId, true);

        internal static bool TryParse(string payload, int styleCount, out BulletVisualFrame result) =>
            TryParse(payload, styleCount, out result, out _);

        internal static bool TryParse(string payload, int styleCount, out BulletVisualFrame result,
            out ProjectileWireError error)
        {
            error = default;
            result = null;
            if (string.IsNullOrEmpty(payload) || payload.Length > 4 * 1024 * 1024
                || styleCount < 1 || styleCount > BulletVisualCatalog.StyleCapacity) return ProjectileWireError.Invalid(out error, "header", "payload_or_style_count");
            ReadOnlySpan<char> rest = payload.AsSpan();
            int firstEntry = rest.IndexOf(';');
            ReadOnlySpan<char> header = firstEntry < 0 ? rest : rest.Slice(0, firstEntry);
            if (!Int(ref header, '|', out int epoch) || !Int(ref header, '|', out int frame)
                || !Int(ref header, '|', out int normal) || !Int(ref header, '|', out int chain)) return ProjectileWireError.Invalid(out error, "header", "identity_or_counts");
            int owner = 0;
            int overflow;
            // Old shadow packets lack the ownership field. They can never
            // authorize native drawing, even when received by a paired host.
            if (header.IndexOf('|') >= 0)
            {
                if (!Int(ref header, '|', out overflow) || !FinalInt(header, out owner)
                    || (owner != 0 && owner != 1)) return ProjectileWireError.Invalid(out error, "header", "overflow_or_ownership");
            }
            else if (!FinalInt(header, out overflow)) return ProjectileWireError.Invalid(out error, "header", "overflow");
            if (epoch < 0 || frame < 0 || normal < 0 || chain < 0
                || normal > OrdinaryLimit || chain > ChainLimit
                || normal + chain > TotalLimit || overflow < 0 || overflow > 65535)
                return ProjectileWireError.Invalid(out error, "capacity", "header_counts");
            int count = normal + chain;
            if ((firstEntry < 0) != (count == 0))
                return InvalidBody(out error, "row_count", null, null, epoch, frame);
            var instances = count == 0 ? Array.Empty<BulletVisualInstance>() : new BulletVisualInstance[count];
            if (count > 0)
            {
                rest = rest.Slice(firstEntry + 1);
                for (int i = 0; i < count; i++)
                {
                    int separator = rest.IndexOf(';');
                    if ((i < count - 1 && separator < 0)
                        || (i == count - 1 && separator >= 0))
                        return InvalidBody(out error, "row_count", null, i, epoch, frame);
                    ReadOnlySpan<char> entry = separator < 0 ? rest : rest.Slice(0, separator);
                    if (!Int(ref entry, ',', out int style) || style < 0 || style >= styleCount)
                        return InvalidBody(out error, "row_field", "style", i, epoch, frame);
                    if (!Float(ref entry, ',', -1000000, 1000000, out float x))
                        return InvalidBody(out error, "row_field", "x", i, epoch, frame);
                    if (!Float(ref entry, ',', -1000000, 1000000, out float y))
                        return InvalidBody(out error, "row_field", "y", i, epoch, frame);
                    if (!Float(ref entry, ',', -100000, 100000, out float rotation))
                        return InvalidBody(out error, "row_field", "rotation", i, epoch, frame);
                    if (!Float(ref entry, ',', -10000, 10000, out float scaleX))
                        return InvalidBody(out error, "row_field", "scale_x", i, epoch, frame);
                    if (!Float(ref entry, ',', -10000, 10000, out float scaleY))
                        return InvalidBody(out error, "row_field", "scale_y", i, epoch, frame);
                    if (!FinalFloat(entry, 0, 100, out float alpha))
                        return InvalidBody(out error, "row_field", "alpha", i, epoch, frame);
                    instances[i] = new BulletVisualInstance(style, x, y, rotation, scaleX, scaleY, alpha);
                    if (separator >= 0) rest = rest.Slice(separator + 1);
                }
            }
            result = new BulletVisualFrame(epoch, frame, normal, chain, overflow, owner == 1, instances);
            return true;
        }

        private static bool InvalidBody(out ProjectileWireError error, string reason, string field,
            int? row, int epoch, int frame)
        {
            error = new(reason, field, row, Epoch: epoch, Tick: frame);
            return false;
        }

        private static bool Int(ref ReadOnlySpan<char> value, char separator, out int parsed)
        {
            parsed = 0;
            int index = value.IndexOf(separator);
            if (index <= 0) return false;
            bool ok = int.TryParse(value.Slice(0, index), NumberStyles.None,
                CultureInfo.InvariantCulture, out parsed);
            value = value.Slice(index + 1);
            return ok;
        }
        private static bool FinalInt(ReadOnlySpan<char> value, out int parsed) =>
            int.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture, out parsed);
        private static bool Float(ref ReadOnlySpan<char> value, char separator,
            float minimum, float maximum, out float parsed)
        {
            parsed = 0;
            int index = value.IndexOf(separator);
            if (index <= 0) return false;
            bool ok = FinalFloat(value.Slice(0, index), minimum, maximum, out parsed);
            value = value.Slice(index + 1);
            return ok;
        }
        private static bool FinalFloat(ReadOnlySpan<char> value, float minimum,
            float maximum, out float parsed) =>
            float.TryParse(value, NumberStyles.Float, CultureInfo.InvariantCulture, out parsed)
            && float.IsFinite(parsed) && parsed >= minimum && parsed <= maximum;
    }

    internal readonly struct BulletVisualInstance
    {
        internal readonly int Style;
        internal readonly float X, Y, Rotation, ScaleX, ScaleY, Alpha;
        internal BulletVisualInstance(int style, float x, float y, float rotation,
            float scaleX, float scaleY, float alpha)
        {
            Style = style; X = x; Y = y; Rotation = rotation;
            ScaleX = scaleX; ScaleY = scaleY; Alpha = alpha;
        }
    }

    internal sealed class BulletVisualShadow
    {
        private readonly int _styleCount;
        private readonly string[] _styleIds;
        private readonly object _sync = new object();
        private int _generation = -1, _epoch = -1, _lastFrame = -1;
        private int _packets, _maxCount, _overflow, _invalid;
        private long _parseTicks, _bytes, _lastReport;
        private readonly int[] _normalMax, _chainMax, _normalFrames, _chainFrames;
        private readonly int[] _currentNormal, _currentChain;
        internal BulletVisualShadow(BulletVisualCatalog catalog)
        {
            _styleCount = catalog.Styles.Count;
            _styleIds = new string[_styleCount];
            for (int i = 0; i < _styleCount; i++) _styleIds[i] = catalog.Styles[i].Id;
            _normalMax = new int[_styleCount]; _chainMax = new int[_styleCount];
            _normalFrames = new int[_styleCount]; _chainFrames = new int[_styleCount];
            _currentNormal = new int[_styleCount]; _currentChain = new int[_styleCount];
        }

        internal void Reset()
        {
            lock (_sync) { _generation = -1; ResetCounters(); }
        }
        internal void ResetIfGeneration(int generation)
        {
            lock (_sync) if (generation == _generation) ResetCounters();
        }
        private void ResetCounters()
        {
            _epoch = -1; _lastFrame = -1; _packets = 0; _maxCount = 0;
            _overflow = 0; _invalid = 0; _parseTicks = 0; _bytes = 0;
            _lastReport = 0;
            Array.Clear(_normalMax); Array.Clear(_chainMax);
            Array.Clear(_normalFrames); Array.Clear(_chainFrames);
        }

        internal BulletVisualFrame Observe(string payload, int generation) => Observe(payload, generation, out _);

        internal BulletVisualFrame Observe(string payload, int generation, out ProjectileWireError error)
        {
            long started = Stopwatch.GetTimestamp();
            bool valid = BulletVisualFrame.TryParse(payload, _styleCount, out BulletVisualFrame frame, out error);
            return ObserveParsed(valid ? frame : null, generation, payload.Length, started);
        }

        internal BulletVisualFrame ObserveParsed(BulletVisualFrame frame, int generation, int payloadLength, long started)
        {
            lock (_sync)
            {
                if (generation < _generation) { Issue205Probe.Current?.Hit(Issue205Counter.F5OldGeneration); return null; }
                if (generation > _generation) { _generation = generation; ResetCounters(); }
                if (frame != null) {
                    Issue205Probe.Current?.Hit(Issue205Counter.F5Parsed);
                    Issue205Probe.Current?.Ordinary(new BulletVisualFrameIdentity(generation, frame.Epoch, frame.Frame, frame.SnapshotSequence, frame.IsQ2));
                }
                if (frame == null || frame.Epoch < _epoch
                    || (frame.Epoch == _epoch && frame.SnapshotSequence <= _lastFrame))
                {
                    Issue205Probe.Current?.Hit(frame == null ? Issue205Counter.F5Invalid : frame.Epoch < _epoch ? Issue205Counter.F5OldEpoch : Issue205Counter.F5OldSequence);
                    if (++_invalid <= 8) LogManager.Log("event=bullet_visual_shadow_rejected");
                    return null;
                }
                if (frame.Epoch != _epoch) { _epoch = frame.Epoch; _lastFrame = -1; }
                _lastFrame = frame.SnapshotSequence;
                _packets++;
                Issue205Probe.Current?.Hit(Issue205Counter.F5Accepted);
                Issue205Probe.Current?.OrdinaryAccepted(new BulletVisualFrameIdentity(generation,frame.Epoch,frame.Frame,frame.SnapshotSequence,frame.IsQ2));
                _bytes += payloadLength;
                _maxCount = Math.Max(_maxCount, frame.Instances.Length);
                _overflow += frame.Overflow;
                Array.Clear(_currentNormal); Array.Clear(_currentChain);
                for (int i = 0; i < frame.Instances.Length; i++)
                {
                    int style = frame.Instances[i].Style;
                    if (i < frame.NormalCount) _currentNormal[style]++;
                    else _currentChain[style]++;
                }
                for (int i = 0; i < _styleCount; i++)
                {
                    _normalMax[i] = Math.Max(_normalMax[i], _currentNormal[i]);
                    _chainMax[i] = Math.Max(_chainMax[i], _currentChain[i]);
                    if (_currentNormal[i] > 0) _normalFrames[i]++;
                    if (_currentChain[i] > 0) _chainFrames[i]++;
                }
                _parseTicks += Stopwatch.GetTimestamp() - started;
                long now = Stopwatch.GetTimestamp();
                if (_lastReport == 0) _lastReport = now;
                if (now - _lastReport < Stopwatch.Frequency * 2) return frame;
                double parseUs = _packets > 0
                    ? _parseTicks * 1000000.0 / Stopwatch.Frequency / _packets : 0;
                LogManager.Log(string.Format(CultureInfo.InvariantCulture,
                    "event=bullet_visual_shadow generation={0} epoch={1} frames={2} maxItems={3} chars={4} overflow={5} invalid={6} parseUsPerFrame={7:F1} coverage={8}",
                    _generation, _epoch, _packets, _maxCount, _bytes, _overflow, _invalid, parseUs,
                    FormatCoverage()));
                _packets = 0; _maxCount = 0; _overflow = 0; _invalid = 0;
                _parseTicks = 0; _bytes = 0; _lastReport = now;
                Array.Clear(_normalMax); Array.Clear(_chainMax);
                Array.Clear(_normalFrames); Array.Clear(_chainFrames);
                return frame;
            }
        }

        internal string CoverageForTests()
        {
            lock (_sync) return FormatCoverage();
        }

        private string FormatCoverage()
        {
            const int visibleLimit = 16;
            var result = new StringBuilder();
            int visible = 0, omitted = 0;
            for (int i = 0; i < _styleCount; i++)
            {
                if (_normalMax[i] == 0 && _chainMax[i] == 0) continue;
                if (visible == visibleLimit) { omitted++; continue; }
                if (visible++ > 0) result.Append(',');
                result.Append("normal.").Append(_styleIds[i]).Append('=')
                    .Append(_normalMax[i]).Append('/').Append(_normalFrames[i]);
                result.Append(",chain.").Append(_styleIds[i]).Append('=')
                    .Append(_chainMax[i]).Append('/').Append(_chainFrames[i]);
            }
            if (omitted > 0) result.Append(",omitted=").Append(omitted);
            return result.ToString();
        }
    }
}
