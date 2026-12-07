using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Threading;
using CF7Launcher.AgentRuntime.Contracts;
using CF7Launcher.AgentRuntime.TrustedRunner;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Guardian
{
    internal sealed class CombatTelemetryStore : IDisposable
    {
        internal const string Schema = "cf7.combat-telemetry.v1";
        internal const int MaximumBodyBytes = 8192;
        private const int Capacity = 256;
        private const int MaximumBatchEvents = 16;
        private const int MaximumFieldLength = 160;
        private const int MaximumSequenceJump = 1024;

        private static readonly HashSet<string> EventFields = new(StringComparer.Ordinal)
        {
            "seq", "kind", "systemFrame", "gameFrame", "inputFrameSeq", "keyboardEpoch",
            "actor", "actorUID", "action", "actionUID", "owner", "phase", "skill", "controlled",
            "target", "damage", "beforeHp", "priorUID", "nearestUID", "highestUID",
            "globalTarget", "localTarget", "targetUID", "eDown", "shiftDown", "tracking",
            "result", "reason", "startX", "startZ", "endX", "endZ", "hitCount",
            "candIndex", "candLen", "candScanned", "hp", "targetHp", "note"
        };

        private static CombatTelemetryStore _current;
        private readonly object _gate = new();
        private readonly Queue<JObject> _events = new(Capacity);
        private readonly Func<JObject> _hostInputState;
        private readonly Func<bool> _isActiveSlotAllowed;
        private JObject _hostInput;
        private long _latestSeq;
        private long _receivedCount;
        private long _rejectedCount;
        private long _evictedCount;
        private bool _disposed;

        internal static CombatTelemetryStore Current => Volatile.Read(ref _current);
        internal bool Enabled => !Volatile.Read(ref _disposed);
        internal string Slot { get; }
        internal string IngestToken { get; } = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(16));

        private CombatTelemetryStore(string slot, Func<JObject> hostInputState, Func<bool> isActiveSlotAllowed)
        {
            Slot = slot;
            _hostInputState = hostInputState;
            _isActiveSlotAllowed = isActiveSlotAllowed;
        }

        internal static CombatTelemetryStore Start(
            RuntimeMode mode, string slot, Func<JObject> hostInputState = null,
            Func<bool> isActiveSlotAllowed = null)
        {
            if (!TrustedRegressionSlots.IsCandidateQualification(mode, slot))
                return null;
            var store = new CombatTelemetryStore(slot, hostInputState, isActiveSlotAllowed);
            if (Interlocked.CompareExchange(ref _current, store, null) != null)
                throw new InvalidOperationException("combat_telemetry_already_started");
            return store;
        }

        internal bool IsSlotActive() => Enabled && (_isActiveSlotAllowed?.Invoke() ?? true);

        internal bool HasValidIngestToken(string token) =>
            CryptographicOperations.FixedTimeEquals(MemoryMarshal.AsBytes(IngestToken.AsSpan()),
                MemoryMarshal.AsBytes(token.AsSpan()));

        internal bool ReceiveEvent(IReadOnlyDictionary<string, string> fields)
        {
            if (!IsSlotActive()) return false;
            if (fields == null || fields.Count > EventFields.Count) return Reject(1);
            var input = new JObject();
            foreach (var field in fields)
                input.Add(field.Key, field.Value);
            return TryPrepareEvent(input, out JObject row) ? Append(new[] { row }) : Reject(1);
        }

        internal bool ReceiveBatch(JObject payload)
        {
            if (!IsSlotActive()) return false;
            if (payload?["events"] is not JArray events) return Reject(1);
            if (payload.Count != 1 || events.Count is < 1 or > MaximumBatchEvents)
                return Reject(Math.Max(1, events.Count));

            var rows = new JObject[events.Count];
            for (int i = 0; i < rows.Length; i++)
            {
                if (!TryPrepareEvent(events[i] as JObject, out rows[i]))
                    return Reject(rows.Length);
            }
            return Append(rows);
        }

        private static bool TryPrepareEvent(JObject input, out JObject row)
        {
            row = null;
            if (input == null || input.Count > EventFields.Count
                || input["seq"] is not JValue sequence
                || sequence.Type is not (JTokenType.Integer or JTokenType.String)
                || !TryParseSequenceNumber(sequence.Type == JTokenType.String
                    ? sequence.Value<string>() : sequence.ToString(Formatting.None), out long seq)
                || seq == 0 || input["kind"]?.Type != JTokenType.String
                || string.IsNullOrWhiteSpace(input.Value<string>("kind")))
                return false;

            foreach (var field in input.Properties())
            {
                if (!EventFields.Contains(field.Name) || !ValidFieldValue(field.Value))
                    return false;
            }
            row = (JObject)input.DeepClone();
            row["seq"] = seq;
            return true;
        }

        private static bool ValidFieldValue(JToken value) => value.Type switch
        {
            JTokenType.String => value.Value<string>() is { Length: <= MaximumFieldLength },
            JTokenType.Integer => long.TryParse(value.ToString(Formatting.None),
                NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture, out _),
            JTokenType.Boolean => true,
            JTokenType.Float => double.IsFinite(value.Value<double>()),
            _ => false
        };

        private static bool TryParseSequenceNumber(string value, out long seq)
        {
            seq = 0;
            return value != null && value.Length <= MaximumFieldLength
                && value.All(ch => ch is >= '0' and <= '9')
                && long.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture, out seq)
                && seq <= QualificationTelemetryReadParametersV1.MaximumAfterSeq;
        }

        private bool Append(JObject[] rows)
        {
            // The providers may acquire the input and launch-state locks.
            JObject hostInput = (JObject)_hostInputState?.Invoke()?.DeepClone();
            if (!IsSlotActive()) return false;
            lock (_gate)
            {
                if (!Enabled) return false;
                long previous = _latestSeq;
                long maximumSequence = _latestSeq + MaximumSequenceJump;
                foreach (JObject row in rows)
                {
                    long seq = row.Value<long>("seq");
                    if (seq <= previous || seq > maximumSequence)
                    {
                        _rejectedCount += rows.Length;
                        return false;
                    }
                    previous = seq;
                }

                long now = (long)Stopwatch.GetElapsedTime(0).TotalMilliseconds;
                foreach (JObject row in rows)
                {
                    if (_events.Count == Capacity)
                    {
                        _events.Dequeue();
                        _evictedCount++;
                    }
                    row["hostMonotonicMs"] = now;
                    _events.Enqueue(row);
                }
                _hostInput = hostInput;
                _latestSeq = previous;
                _receivedCount += rows.Length;
                return true;
            }
        }

        private bool Reject(int count)
        {
            lock (_gate)
            {
                if (Enabled) _rejectedCount += count;
                return false;
            }
        }

        internal JObject Snapshot(long afterSeq = 0, int maxEvents = QualificationTelemetryReadParametersV1.DefaultLimit)
        {
            if (afterSeq is < 0 or > QualificationTelemetryReadParametersV1.MaximumAfterSeq)
                throw new ArgumentOutOfRangeException(nameof(afterSeq));

            bool slotActive = IsSlotActive();
            lock (_gate)
            {
                // Keep order so a caller can page using the sequence of the last returned event.
                return new JObject
                {
                    ["schema"] = Schema,
                    ["enabled"] = slotActive && Enabled,
                    ["latestSeq"] = _latestSeq,
                    ["receivedCount"] = _receivedCount,
                    ["droppedCount"] = _rejectedCount + _evictedCount,
                    ["rejectedCount"] = _rejectedCount,
                    ["evictedCount"] = _evictedCount,
                    ["oldestSeq"] = _events.TryPeek(out var oldest) ? oldest.Value<long>("seq") : 0,
                    ["hostInput"] = _hostInput?.DeepClone(),
                    ["events"] = new JArray(_events.Where(row => row.Value<long>("seq") > afterSeq)
                        .Take(Math.Clamp(maxEvents, 1, Capacity)).Select(row => row.DeepClone()))
                };
            }
        }

        public void Dispose()
        {
            lock (_gate)
            {
                Volatile.Write(ref _disposed, true);
                _events.Clear();
                _hostInput = null;
            }
            Interlocked.CompareExchange(ref _current, null, this);
        }
    }
}
