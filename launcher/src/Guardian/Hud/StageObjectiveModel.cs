using System;
using System.Collections.Generic;
using System.Globalization;

namespace CF7Launcher.Guardian.Hud
{
    /// <summary>
    /// 关卡作战态势接收接口。解耦 XmlSocketServer 快车道解析与 StageHubWidget 展示。
    /// AS2 是波次、过波条件和计时池的唯一权威，Host 只做严格校验与投影。
    /// </summary>
    public interface IStageObjectiveSink
    {
        void ApplyStageLocation(StageLocationSnapshot location);
        void ApplyWaveUpdate(StageWaveSnapshot wave);
        void ClearWave();
        void SetStageObjective(StageSecondaryObjective objective);
        void UpsertTimerPool(string id, int remainingSeconds, string label);
        void ClearTimerPool(string id);
        void ClearAllTimerPools();
        void ResetOnDisconnect();
    }

    /// <summary>同一连接显式协商后接收 W#|runId|index|total|阶段或完整 W2 载荷。</summary>
    public sealed class StageLocationSnapshot
    {
        private StageLocationSnapshot() { }
        public enum Phase { Enter, Area, Combat, Cleared, Leave }
        public string RunId { get; private init; }
        public int Index { get; private init; }
        public int Total { get; private init; }
        public Phase State { get; private init; }
        public StageWaveSnapshot Wave { get; private init; }

        internal static bool TryParse(string payload, out StageLocationSnapshot result)
        {
            result = null;
            if (string.IsNullOrEmpty(payload) || payload.Length > 256) return false;
            string[] fields = payload.Split('|', 5);
            if (fields.Length != 5 || fields[0] != "#" || fields[1].Length is <= 4 or > 96
                || !fields[1].StartsWith("run.", StringComparison.Ordinal)
                || !int.TryParse(fields[2], NumberStyles.None, CultureInfo.InvariantCulture, out int index)
                || !int.TryParse(fields[3], NumberStyles.None, CultureInfo.InvariantCulture, out int total)
                || index < 1 || index > total || total > 999) return false;
            foreach (char c in fields[1])
                if (!char.IsAsciiLetterOrDigit(c) && c != '.' && c != '-' && c != '_') return false;
            StageWaveSnapshot wave = null;
            Phase phase;
            switch (fields[4])
            {
                case "enter": phase = Phase.Enter; break;
                case "area": phase = Phase.Area; break;
                case "cleared": phase = Phase.Cleared; break;
                case "leave": phase = Phase.Leave; break;
                default:
                    if (!StageWaveSnapshot.TryParseV2(fields[4], out _, out wave)
                        || wave.SubStageIndex != (total > 1 ? index : 0)
                        || wave.SubStageCount != (total > 1 ? total : 0)) return false;
                    phase = Phase.Combat;
                    break;
            }
            result = new StageLocationSnapshot { RunId = fields[1], Index = index, Total = total, State = phase, Wave = wave };
            return true;
        }
    }

    public sealed class StageWaveSnapshot
    {
        public int Wave { get; init; }
        public int TotalWaves { get; init; }
        public int DurationSeconds { get; init; }
        public int RemainingSeconds { get; init; }
        public bool HasTimer { get; init; }
        public string State { get; init; } = "";
        public int EnemyCount { get; init; }
        public bool HasFinishRequirement { get; init; }
        public int FinishRequirement { get; init; }
        public bool HasInitialEnemies { get; init; }
        public int InitialEnemies { get; init; }
        public int SubStageIndex { get; init; }
        public int SubStageCount { get; init; }
        public bool IsV2 { get; init; }

        /// <summary>
        /// 旧帧只按可信的作战需求和多图进度显示。新协议单图定位由 Location 驱动。
        /// </summary>
        public bool HasCombatDisplayDemand
        {
            get
            {
                if (TotalWaves > 1 || SubStageCount > 1) return true;
                if (HasTimer) return true;
                if (HasFinishRequirement && FinishRequirement < 0) return true;
                return false;
            }
        }

        public bool IsFinalWave => TotalWaves > 1 && Wave >= TotalWaves;

        /// <summary>纯定时或事件推进波（FinishRequirement &lt; 0，杀敌不能提前过波）。</summary>
        public bool IsPureTimedOrEventWave => HasFinishRequirement && FinishRequirement < 0;

        /// <summary>可信的“还差 N 个过波”读数；仅在 v2 且 FinishRequirement >= 0 时有效。</summary>
        public bool HasReliableRemainingToKill => HasFinishRequirement && FinishRequirement >= 0;

        public int RemainingToKill => HasReliableRemainingToKill
            ? Math.Max(0, EnemyCount - FinishRequirement)
            : Math.Max(0, EnemyCount);

        public static bool TryParseFrame(string payload, out bool clear, out StageWaveSnapshot wave)
        {
            // W2| 也可能是旧协议第 2 波。按字段数选择唯一解析器，坏帧不能降级重解。
            int separators = 0;
            if (payload != null)
                foreach (char c in payload) if (c == '|') separators++;
            return separators == 10
                ? TryParseV2(payload, out clear, out wave)
                : TryParseV1(payload, out clear, out wave);
        }

        public static bool TryParseV1(string payload, out bool clear, out StageWaveSnapshot wave)
        {
            clear = false;
            wave = null;
            if (string.IsNullOrEmpty(payload)) return false;
            if (payload == "隐藏")
            {
                clear = true;
                return true;
            }
            string[] parts = payload.Split('|');
            if (parts.Length < 4 || parts.Length > 5) return false;
            if (!int.TryParse(parts[0], NumberStyles.None, CultureInfo.InvariantCulture, out int waveNum)
                || waveNum < 1 || waveNum > 999)
                return false;
            if (!int.TryParse(parts[1], NumberStyles.None, CultureInfo.InvariantCulture, out int total)
                || total < 1 || total > 999 || waveNum > total)
                return false;

            string timerStr = parts[2] ?? "";
            string state = parts[3] ?? "";
            int enemies = 0;
            if (parts.Length >= 5 && !string.IsNullOrEmpty(parts[4]))
            {
                if (!int.TryParse(parts[4], NumberStyles.Integer, CultureInfo.InvariantCulture, out enemies)
                    || enemies < 0 || enemies > 99999)
                    return false;
            }

            bool hasTimer = false;
            int remainingSeconds = 0;
            if (state == "计时")
            {
                if (!TryParseMmSs(timerStr, out remainingSeconds)) return false;
                hasTimer = true;
            }
            else if (state != "波次" && state != "隐藏")
            {
                return false;
            }

            wave = new StageWaveSnapshot
            {
                Wave = waveNum,
                TotalWaves = total,
                DurationSeconds = 0,
                RemainingSeconds = remainingSeconds,
                HasTimer = hasTimer,
                State = state,
                EnemyCount = enemies,
                HasFinishRequirement = false,
                FinishRequirement = 0,
                HasInitialEnemies = false,
                InitialEnemies = 0,
                SubStageIndex = 0,
                SubStageCount = 0,
                IsV2 = false
            };
            return true;
        }

        /// <summary>
        /// 解析 AS2 P3 扩展波次帧：
        /// 2|wave|total|durationSec|remainingSec|finishReq|initialEnemies|enemyCount|mode|subIdx|subTotal
        /// </summary>
        public static bool TryParseV2(string payload, out bool clear, out StageWaveSnapshot wave)
        {
            clear = false;
            wave = null;
            if (string.IsNullOrEmpty(payload) || !payload.StartsWith("2|", StringComparison.Ordinal))
                return false;
            string[] parts = payload.Split('|');
            if (parts.Length != 11) return false;

            if (!int.TryParse(parts[1], NumberStyles.None, CultureInfo.InvariantCulture, out int waveNum)
                || waveNum < 1 || waveNum > 999)
                return false;
            if (!int.TryParse(parts[2], NumberStyles.None, CultureInfo.InvariantCulture, out int total)
                || total < 1 || total > 999 || waveNum > total)
                return false;
            if (!int.TryParse(parts[3], NumberStyles.None, CultureInfo.InvariantCulture, out int durationSec)
                || durationSec < 0 || durationSec > 86400)
                return false;
            if (!int.TryParse(parts[4], NumberStyles.None, CultureInfo.InvariantCulture, out int remainingSec)
                || remainingSec < 0 || remainingSec > 86400)
                return false;
            if (!int.TryParse(parts[5], NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture, out int finishReq)
                || finishReq < -999 || finishReq > 99999)
                return false;
            if (!int.TryParse(parts[6], NumberStyles.None, CultureInfo.InvariantCulture, out int initialEnemies)
                || initialEnemies < 0 || initialEnemies > 99999)
                return false;
            if (!int.TryParse(parts[7], NumberStyles.None, CultureInfo.InvariantCulture, out int enemyCount)
                || enemyCount < 0 || enemyCount > 99999)
                return false;

            string mode = parts[8] ?? "";
            if (mode != "timed" && mode != "wave" && mode != "hold" && mode != "single" && mode != "event")
                return false;

            if (!int.TryParse(parts[9], NumberStyles.None, CultureInfo.InvariantCulture, out int subIdx)
                || subIdx < 0 || subIdx > 999)
                return false;
            if (!int.TryParse(parts[10], NumberStyles.None, CultureInfo.InvariantCulture, out int subTotal)
                || subTotal < 0 || subTotal > 999)
                return false;

            if (remainingSec > durationSec || subIdx > subTotal || (subIdx == 0) != (subTotal == 0)) return false;
            string expectedMode = finishReq < 0 ? (durationSec > 0 ? "hold" : "event")
                : durationSec > 0 ? "timed" : total > 1 ? "wave" : "single";
            if (mode != expectedMode) return false;
            bool hasTimer = durationSec > 0;
            string normalizedState = mode == "timed" ? "计时"
                : mode == "hold" ? "坚守"
                : mode == "single" ? "隐藏"
                : mode == "event" ? "事件"
                : "波次";

            wave = new StageWaveSnapshot
            {
                Wave = waveNum,
                TotalWaves = total,
                DurationSeconds = durationSec,
                RemainingSeconds = remainingSec,
                HasTimer = hasTimer,
                State = normalizedState,
                EnemyCount = enemyCount,
                HasFinishRequirement = true,
                FinishRequirement = finishReq,
                HasInitialEnemies = initialEnemies > 0,
                InitialEnemies = initialEnemies,
                SubStageIndex = subIdx,
                SubStageCount = subTotal,
                IsV2 = true
            };
            return true;
        }

        public static bool TryParseMmSs(string text, out int totalSeconds)
        {
            totalSeconds = 0;
            if (string.IsNullOrEmpty(text)) return false;
            int colon = text.IndexOf(':');
            if (colon <= 0 || colon >= text.Length - 1) return false;
            if (!int.TryParse(text.Substring(0, colon), NumberStyles.None, CultureInfo.InvariantCulture, out int min))
                return false;
            if (!int.TryParse(text.Substring(colon + 1), NumberStyles.None, CultureInfo.InvariantCulture, out int sec))
                return false;
            if (min < 0 || min > 1440 || sec < 0 || sec >= 60) return false;
            totalSeconds = min * 60 + sec;
            return true;
        }

        public static string FormatSeconds(int totalSeconds)
        {
            int clamped = Math.Max(0, totalSeconds);
            int min = clamped / 60;
            int sec = clamped % 60;
            return min.ToString("00", CultureInfo.InvariantCulture) + ":"
                + sec.ToString("00", CultureInfo.InvariantCulture);
        }

        /// <summary>
        /// 推进型（advance）计时的动态琥珀阈值：避免魔神阿蒙等 6–10s 短波全程亮琥珀。
        /// </summary>
        public static int AdvanceAmberThresholdSeconds(int durationSeconds)
        {
            if (durationSeconds <= 0) return 10;
            return Math.Min(10, Math.Max(3, (int)Math.Floor(durationSeconds * 0.3)));
        }
    }

    public sealed class StageTimerPoolEntry
    {
        public string Id { get; init; } = "";
        public string Label { get; set; } = "";
        public int RemainingSeconds { get; set; }
        public int ObservedMaxSeconds { get; set; }
        public bool IsFailKind { get; init; } = true;
        public long OrderSeq { get; init; }

        public bool IsCritical => IsFailKind && RemainingSeconds <= 10;
        public bool IsWarning => IsFailKind && RemainingSeconds > 10 && RemainingSeconds <= 60;
    }

    public enum StageSecondaryObjectiveKind
    {
        Objective,
        Protect,
        Warning,
        Completed,
        Failed
    }

    public sealed class StageSecondaryObjective
    {
        public string Id { get; init; } = "";
        public string Label { get; set; } = "";
        public string StatusText { get; set; } = "";
        public StageSecondaryObjectiveKind Kind { get; set; } = StageSecondaryObjectiveKind.Objective;

        internal const string StageId = "stage";
        internal static bool TryParseStageCode(string code, out StageSecondaryObjective value)
        {
            value = null;
            if (code == "none") return true;
            (string Label, string Status, StageSecondaryObjectiveKind Kind) row = code switch
            {
                "relay_ready" => ("有源中继", "待部署", StageSecondaryObjectiveKind.Objective),
                "relay_guard" => ("有源中继", "保护中", StageSecondaryObjectiveKind.Protect),
                "roof_offline" => ("屋顶供电", "已中断", StageSecondaryObjectiveKind.Warning),
                "roof_restored" => ("屋顶供电", "已恢复", StageSecondaryObjectiveKind.Completed),
                "clinic" => ("新人救援", "到卫生所接应", StageSecondaryObjectiveKind.Objective),
                "rescue_hold" => ("掩护卫生所撤离", "坚守中", StageSecondaryObjectiveKind.Protect),
                _ => default
            };
            if (row.Label == null) return false;
            value = new StageSecondaryObjective { Id = StageId, Label = row.Label, StatusText = row.Status, Kind = row.Kind };
            return true;
        }
    }

    /// <summary>
    /// 关卡作战态势可变存储（仅 UI 线程读写）。负责波次、计时池、次要目标、短波播报与冻结态。
    /// </summary>
    public sealed class StageObjectiveStore
    {
        public const int WaveAnnounceDurationMs = 1100;

        private readonly List<StageTimerPoolEntry> _timers = new List<StageTimerPoolEntry>();
        private readonly List<StageSecondaryObjective> _objectives = new List<StageSecondaryObjective>();
        private long _timerOrderSeq;

        private StageWaveSnapshot _wave;
        private int _observedWaveMaxSeconds;
        private int _lastWaveNumber;
        private int _lastTotalWaves;

        private string _announceText;
        private int _announceRemainingMs;

        public StageWaveSnapshot Wave => _wave;
        public StageLocationSnapshot Location { get; private set; }
        public bool HasLocation => Location != null && Location.State != StageLocationSnapshot.Phase.Leave;
        internal bool RoomEnded => Location?.State is StageLocationSnapshot.Phase.Leave or StageLocationSnapshot.Phase.Cleared;
        public IReadOnlyList<StageTimerPoolEntry> Timers => _timers;
        public IReadOnlyList<StageSecondaryObjective> Objectives => _objectives;
        public string AnnounceText => _announceRemainingMs > 0 ? _announceText : null;
        public bool HasActiveAnnounce => _announceRemainingMs > 0 && !string.IsNullOrEmpty(_announceText);

        /// <summary>按 ADR R5：仅在存在作战展示需求时显示主条。</summary>
        public bool ShouldShowCombatBar =>
            HasLocation || (_wave != null && _wave.HasCombatDisplayDemand)
            || _timers.Count > 0
            || _objectives.Count > 0;

        /// <summary>决策态顶部是否应展示作战标头（普通地图无作战数据时不画）。</summary>
        public bool HasAnyCombatHeaderData => ShouldShowCombatBar;

        /// <summary>按 ADR R5：存在失败计时池或并行次要目标时按需启用 18px 极细副条。</summary>
        public bool HasSubRow => _timers.Count > 0 || _objectives.Count > 0;

        public bool HasCriticalFailTimer
        {
            get
            {
                for (int i = 0; i < _timers.Count; i++)
                    if (_timers[i].IsCritical) return true;
                return false;
            }
        }

        public int EffectiveWaveDurationSeconds
        {
            get
            {
                if (_wave == null || !_wave.HasTimer) return 0;
                if (_wave.DurationSeconds > 0) return _wave.DurationSeconds;
                return _observedWaveMaxSeconds;
            }
        }

        /// <summary>当前波次内可信进度（0..1）；P1 v1 无可靠总量返回 null。</summary>
        public float? CurrentWaveProgress
        {
            get
            {
                if (_wave == null || !_wave.IsV2) return null;
                if (_wave.IsPureTimedOrEventWave)
                {
                    if (_wave.DurationSeconds <= 0) return null;
                    float elapsed = _wave.DurationSeconds - _wave.RemainingSeconds;
                    return Math.Max(0f, Math.Min(1f, elapsed / _wave.DurationSeconds));
                }
                if (_wave.HasReliableRemainingToKill && _wave.HasInitialEnemies)
                {
                    int targetKills = Math.Max(1, _wave.InitialEnemies - _wave.FinishRequirement);
                    int done = targetKills - _wave.RemainingToKill;
                    return Math.Max(0f, Math.Min(1f, (float)done / targetKills));
                }
                return null;
            }
        }

        /// <summary>返回按最早到期升序排列的失败计时池副本。</summary>
        public List<StageTimerPoolEntry> GetOrderedTimers()
        {
            var list = new List<StageTimerPoolEntry>(_timers);
            list.Sort((a, b) =>
            {
                int failCmp = b.IsFailKind.CompareTo(a.IsFailKind);
                if (failCmp != 0) return failCmp;
                int remCmp = a.RemainingSeconds.CompareTo(b.RemainingSeconds);
                if (remCmp != 0) return remCmp;
                return a.OrderSeq.CompareTo(b.OrderSeq);
            });
            return list;
        }

        internal bool ApplyLocation(StageLocationSnapshot next)
        {
            var prev = Location;
            if (prev != null && (prev.RunId != next.RunId || prev.Total != next.Total || next.Index < prev.Index))
                return false;
            if (prev != null && prev.Index == next.Index)
            {
                // 离场后保留图号作为下界。重复握手不能倒退至准备态或上一波。
                if (prev.State == StageLocationSnapshot.Phase.Leave
                    || (prev.State == StageLocationSnapshot.Phase.Cleared && next.State != StageLocationSnapshot.Phase.Leave)
                    || next.State is StageLocationSnapshot.Phase.Enter or StageLocationSnapshot.Phase.Area)
                    return false;
                if (next.Wave != null && (prev.State == StageLocationSnapshot.Phase.Area
                    || (_wave != null && (next.Wave.Wave < _wave.Wave || next.Wave.TotalWaves != _wave.TotalWaves))))
                    return false;
            }
            if (prev == null || prev.Index != next.Index
                || next.State is StageLocationSnapshot.Phase.Cleared or StageLocationSnapshot.Phase.Leave)
                ClearAll();
            Location = next;
            if (next.Wave != null) ApplyWave(next.Wave);
            return true;
        }

        public bool ApplyWave(StageWaveSnapshot next)
        {
            if (next == null) return false;
            bool waveChanged = _wave == null
                || next.Wave != _lastWaveNumber
                || next.TotalWaves != _lastTotalWaves;

            if (waveChanged)
            {
                _observedWaveMaxSeconds = next.HasTimer
                    ? Math.Max(next.DurationSeconds, next.RemainingSeconds)
                    : 0;
                // 仅在多波切换（新波次到来且并非首波初始化重复）或最终波时触发短闪播报
                bool isMultiWaveAdvance = next.TotalWaves > 1 && _lastWaveNumber > 0 && next.Wave != _lastWaveNumber;
                if (isMultiWaveAdvance)
                {
                    _announceText = next.IsFinalWave
                        ? "最终波开始"
                        : "第 " + next.Wave.ToString("00", CultureInfo.InvariantCulture) + " 波开始";
                    _announceRemainingMs = WaveAnnounceDurationMs;
                }
                else
                {
                    _announceText = null;
                    _announceRemainingMs = 0;
                }
            }
            else if (next.HasTimer)
            {
                _observedWaveMaxSeconds = Math.Max(_observedWaveMaxSeconds,
                    Math.Max(next.DurationSeconds, next.RemainingSeconds));
            }

            _wave = next;
            _lastWaveNumber = next.Wave;
            _lastTotalWaves = next.TotalWaves;
            return true;
        }

        public bool ClearWave()
        {
            if (_wave == null && _announceText == null) return false;
            _wave = null;
            _observedWaveMaxSeconds = 0;
            _lastWaveNumber = 0;
            _lastTotalWaves = 0;
            _announceText = null;
            _announceRemainingMs = 0;
            return true;
        }

        public bool UpsertTimerPool(string id, int remainingSeconds, string label)
        {
            if (string.IsNullOrEmpty(id)) return false;
            int clamped = Math.Max(0, remainingSeconds);
            string safeLabel = string.IsNullOrWhiteSpace(label) ? id : label.Trim();
            for (int i = 0; i < _timers.Count; i++)
            {
                if (string.Equals(_timers[i].Id, id, StringComparison.Ordinal))
                {
                    _timers[i].RemainingSeconds = clamped;
                    _timers[i].Label = safeLabel;
                    if (clamped > _timers[i].ObservedMaxSeconds)
                        _timers[i].ObservedMaxSeconds = clamped;
                    return true;
                }
            }
            _timers.Add(new StageTimerPoolEntry
            {
                Id = id,
                Label = safeLabel,
                RemainingSeconds = clamped,
                ObservedMaxSeconds = Math.Max(1, clamped),
                IsFailKind = true,
                OrderSeq = ++_timerOrderSeq
            });
            return true;
        }

        public bool ClearTimerPool(string id)
        {
            if (string.IsNullOrEmpty(id)) return false;
            for (int i = _timers.Count - 1; i >= 0; i--)
            {
                if (string.Equals(_timers[i].Id, id, StringComparison.Ordinal))
                {
                    _timers.RemoveAt(i);
                    return true;
                }
            }
            return false;
        }

        public bool ClearAllTimerPools()
        {
            if (_timers.Count == 0) return false;
            _timers.Clear();
            return true;
        }

        public bool UpsertSecondaryObjective(string id, string label, string statusText, StageSecondaryObjectiveKind kind)
        {
            if (string.IsNullOrEmpty(id)) return false;
            for (int i = 0; i < _objectives.Count; i++)
            {
                if (string.Equals(_objectives[i].Id, id, StringComparison.Ordinal))
                {
                    _objectives[i].Label = label ?? "";
                    _objectives[i].StatusText = statusText ?? "";
                    _objectives[i].Kind = kind;
                    return true;
                }
            }
            _objectives.Add(new StageSecondaryObjective
            {
                Id = id,
                Label = label ?? "",
                StatusText = statusText ?? "",
                Kind = kind
            });
            return true;
        }

        public bool ClearSecondaryObjective(string id)
        {
            for (int i = _objectives.Count - 1; i >= 0; i--)
            {
                if (string.Equals(_objectives[i].Id, id, StringComparison.Ordinal))
                {
                    _objectives.RemoveAt(i);
                    return true;
                }
            }
            return false;
        }

        public bool ClearAll()
        {
            bool had = Location != null || _wave != null || _timers.Count > 0 || _objectives.Count > 0 || _announceText != null;
            Location = null;
            _wave = null;
            _observedWaveMaxSeconds = 0;
            _lastWaveNumber = 0;
            _lastTotalWaves = 0;
            _announceText = null;
            _announceRemainingMs = 0;
            _timers.Clear();
            _objectives.Clear();
            return had;
        }

        public bool Tick(int deltaMs)
        {
            if (_announceRemainingMs <= 0) return false;
            _announceRemainingMs -= Math.Max(1, deltaMs);
            if (_announceRemainingMs <= 0)
            {
                _announceRemainingMs = 0;
                _announceText = null;
                return true;
            }
            return false;
        }
    }
}
