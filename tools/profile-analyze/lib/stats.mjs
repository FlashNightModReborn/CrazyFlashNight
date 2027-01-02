// Pure math, percentile, trajectory, precision-safe BigInt QPC alignment,
// Win32 QS_*, FlightRecorderRing, AS2 v3 6-bucket, and zero-PII redaction helpers.
// Compatible with Node.js 20.12+ and 24.x (zero external dependencies).

export const MIB = 1024 * 1024;
const RUN_ID_RE = /^[0-9a-f]{32}$/i;

export function normalizeRunId(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!RUN_ID_RE.test(trimmed)) return null;
  return trimmed.toLowerCase();
}

export function round(value, digits = 3) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

export function toFiniteNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/**
 * Precision-safe BigInt conversion (H01):
 * Numeric inputs MUST be Number.isSafeInteger; larger 64-bit integers must be passed
 * as exact decimal strings extracted prior to JSON.parse.
 */
export function toBigIntSafe(value) {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) return null;
    return BigInt(value);
  }
  if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) {
    try {
      return BigInt(value.trim());
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * JSON-aware top-level raw integer token extractor (H01, Node 20.12+ compatible).
 * Scans a single JSON object line and captures exact unparsed decimal integer strings
 * for requested top-level property names BEFORE JSON.parse rounds values > 2^53 - 1.
 * Safely skips string literals (with escapes) and nested objects/arrays.
 */
export function extractTopLevelRawIntTokens(jsonLine, targetKeys) {
  const out = Object.create(null);
  if (typeof jsonLine !== 'string' || !jsonLine.length) return out;
  const wanted = new Set(targetKeys);
  const len = jsonLine.length;
  let i = 0;

  const skipWs = () => {
    while (i < len) {
      const c = jsonLine.charCodeAt(i);
      if (c === 32 || c === 9 || c === 10 || c === 13) i++;
      else break;
    }
  };

  const readString = () => {
    if (jsonLine.charCodeAt(i) !== 34) return null;
    i++; // opening quote
    let raw = '';
    while (i < len) {
      const ch = jsonLine[i++];
      if (ch === '\\') {
        if (i < len) raw += '\\' + jsonLine[i++];
      } else if (ch === '"') {
        return raw;
      } else {
        raw += ch;
      }
    }
    return null;
  };

  skipWs();
  if (i >= len || jsonLine[i] !== '{') return out;
  i++; // enter root object

  let depth = 1;
  let expectKey = true;

  while (i < len && depth > 0) {
    skipWs();
    if (i >= len) break;
    const ch = jsonLine[i];

    if (depth === 1 && expectKey) {
      if (ch === '}') {
        depth = 0;
        break;
      }
      if (ch === ',') {
        i++;
        continue;
      }
      if (ch !== '"') break;
      const key = readString();
      if (key === null) break;
      skipWs();
      if (i >= len || jsonLine[i] !== ':') break;
      i++; // colon
      skipWs();
      if (i >= len) break;

      if (wanted.has(key)) {
        const valStart = i;
        if (jsonLine[i] === '-') i++;
        const digitsStart = i;
        while (i < len) {
          const c = jsonLine.charCodeAt(i);
          if (c >= 48 && c <= 57) i++;
          else break;
        }
        if (i > digitsStart) {
          const next = i < len ? jsonLine[i] : '';
          // Reject floats / scientific notation (e.g. 1.5 or 1e20); accept only pure integers.
          if (next !== '.' && next !== 'e' && next !== 'E') {
            out[key] = jsonLine.slice(valStart, i);
          } else {
            // Rewind to let generic value skipper consume the float cleanly.
            i = valStart;
          }
        } else {
          i = valStart;
        }
      }
      expectKey = false;
      continue;
    }

    if (ch === '"') {
      if (readString() === null) break;
    } else if (ch === '{' || ch === '[') {
      depth++;
      i++;
    } else if (ch === '}' || ch === ']') {
      depth--;
      i++;
    } else if (ch === ',' && depth === 1) {
      i++;
      expectKey = true;
    } else {
      i++;
    }
  }

  return out;
}

export function bytesToMiB(bytes, digits = 2) {
  const n = toFiniteNumber(bytes);
  if (n === null) return null;
  return round(n / MIB, digits);
}

export function parseUtcMs(iso) {
  if (typeof iso !== 'string' || !iso.trim()) return null;
  const ms = Date.parse(iso.trim());
  return Number.isFinite(ms) ? ms : null;
}

export function percentile(sortedValues, p) {
  if (!Array.isArray(sortedValues) || sortedValues.length === 0) return null;
  const idx = Math.min(
    sortedValues.length - 1,
    Math.max(0, Math.ceil(sortedValues.length * p) - 1)
  );
  return sortedValues[idx];
}

export function summarizeDistribution(values, digits = 2) {
  const clean = [];
  let sum = 0;
  for (const v of values) {
    if (isFiniteNumber(v)) {
      clean.push(v);
      sum += v;
    }
  }
  if (clean.length === 0) {
    return { count: 0, min: null, mean: null, p50: null, p95: null, p99: null, max: null };
  }
  clean.sort((a, b) => a - b);
  return {
    count: clean.length,
    min: round(clean[0], digits),
    mean: round(sum / clean.length, digits),
    p50: round(percentile(clean, 0.5), digits),
    p95: round(percentile(clean, 0.95), digits),
    p99: round(percentile(clean, 0.99), digits),
    max: round(clean[clean.length - 1], digits)
  };
}

/**
 * Compute start / min / peak / end / delta / OLS linear slope (units per minute)
 * over samples [{ tMs, value }].
 * M07: Preserves null timestamps cleanly — samples without timestamps still contribute to
 * start/min/peak/end/delta, while only timestamped points participate in duration & OLS slope.
 * M05: Returns r2: null when Y variance is zero (constant series).
 */
export function computeTrajectory(points, { scale = 1, digits = 2 } = {}) {
  const allValues = [];
  const timed = [];
  for (let idx = 0; idx < points.length; idx++) {
    const pt = points[idx];
    if (!pt) continue;
    const raw = toFiniteNumber(pt.value);
    if (raw === null) continue;
    const scaled = raw * scale;
    allValues.push(scaled);
    const tMs = toFiniteNumber(pt.tMs);
    if (tMs !== null) {
      timed.push({ tMs, value: scaled, idx });
    }
  }

  if (allValues.length === 0) {
    return {
      samples: 0,
      start: null,
      min: null,
      peak: null,
      end: null,
      delta: null,
      durationSec: null,
      slopePerMin: null,
      r2: null
    };
  }

  let min = Infinity;
  let peak = -Infinity;
  for (const v of allValues) {
    if (v < min) min = v;
    if (v > peak) peak = v;
  }

  let startVal = allValues[0];
  let endVal = allValues[allValues.length - 1];
  let durationSec = null;
  let slopePerMin = null;
  let r2 = null;

  if (timed.length === allValues.length) {
    timed.sort((a, b) => a.tMs - b.tMs || a.idx - b.idx);
    startVal = timed[0].value;
    endVal = timed[timed.length - 1].value;
  }

  if (timed.length >= 2) {
    timed.sort((a, b) => a.tMs - b.tMs || a.idx - b.idx);
    const first = timed[0];
    const last = timed[timed.length - 1];
    durationSec = round(Math.max(0, (last.tMs - first.tMs) / 1000), 2);
    if (last.tMs > first.tMs) {
      const t0 = first.tMs;
      const n = timed.length;
      let sumX = 0;
      let sumY = 0;
      for (const pt of timed) {
        sumX += (pt.tMs - t0) / 60000;
        sumY += pt.value;
      }
      const meanX = sumX / n;
      const meanY = sumY / n;
      let sxx = 0;
      let sxy = 0;
      let syy = 0;
      for (const pt of timed) {
        const dx = (pt.tMs - t0) / 60000 - meanX;
        const dy = pt.value - meanY;
        sxx += dx * dx;
        sxy += dx * dy;
        syy += dy * dy;
      }
      if (sxx > 0) {
        slopePerMin = round(sxy / sxx, 3);
        r2 = syy > 0 ? round((sxy * sxy) / (sxx * syy), 3) : null;
      }
    }
  } else if (timed.length === 1) {
    durationSec = 0;
  }

  return {
    samples: allValues.length,
    start: round(startVal, digits),
    min: round(min, digits),
    peak: round(peak, digits),
    end: round(endVal, digits),
    delta: round(endVal - startVal, digits),
    durationSec,
    slopePerMin,
    r2
  };
}

/**
 * Exact BigInt QPC delta in milliseconds with symmetric half-away-from-zero microsecond rounding (M06).
 */
export function computeQpcElapsedMs(qpcTicks, qpcOrigin, qpcFreq) {
  const ticks = toBigIntSafe(qpcTicks);
  const origin = toBigIntSafe(qpcOrigin);
  const freq = toBigIntSafe(qpcFreq);
  if (ticks === null || origin === null || freq === null || freq <= 0n) return null;
  const diff = ticks - origin;
  const num = diff * 1_000_000n;
  const half = freq / 2n;
  const roundedMicros = diff >= 0n ? (num + half) / freq : (num - half) / freq;
  const ms = Number(roundedMicros) / 1000;
  return Number.isFinite(ms) ? round(ms, 3) : null;
}

// Win32 GetQueueStatus HIWORD bitmask flags (QS_ALLINPUT = 0x04FF).
const QS_FLAGS = [
  [0x0001, 'QS_KEY'],
  [0x0002, 'QS_MOUSEMOVE'],
  [0x0004, 'QS_MOUSEBUTTON'],
  [0x0008, 'QS_POSTMESSAGE'],
  [0x0010, 'QS_TIMER'],
  [0x0020, 'QS_PAINT'],
  [0x0040, 'QS_SENDMESSAGE'],
  [0x0080, 'QS_HOTKEY'],
  [0x0100, 'QS_ALLPOSTMESSAGE'],
  [0x0400, 'QS_RAWINPUT']
];

export function decodeQueueStatusHiWord(mask) {
  const n = toFiniteNumber(mask);
  if (n === null || n < 0) return null;
  const u = (n >>> 0) & 0xffff;
  const flags = [];
  for (const [bit, label] of QS_FLAGS) {
    if ((u & bit) !== 0) flags.push(label);
  }
  return {
    raw: u,
    hex: '0x' + u.toString(16).toUpperCase().padStart(4, '0'),
    flags
  };
}

// Exact kind codes from launcher/src/Diagnostic/FlightRecorderRing.cs:27-32, 594-608.
export const FLIGHT_KIND_NAMES = {
  1: 'ui_tick',
  2: 'watchdog_tick',
  3: 'compositor_sample',
  4: 'as2_sample',
  5: 'panel_state',
  6: 'freeze_probe'
};

export const FREEZE_PHASE_CODES = {
  0: 'unknown',
  1: 'stale_enter',
  2: 'stale_tick',
  3: 'stale_exit',
  4: 'queue_probe',
  5: 'queue_probe_pending',
  6: 'hung_window',
  7: 'vacuum',
  8: 'hung_exit'
};

/**
 * Decode a strict 7-element FlightRecorderRing tuple: [tMs, kind, scene, a, b, c, flags] (M09).
 * Rejects tuples with wrong arity or non-finite elements.
 */
export function decodeFlightEntry(raw) {
  if (!Array.isArray(raw) || raw.length !== 7) return null;
  const tMs = toFiniteNumber(raw[0]);
  const kindCode = toFiniteNumber(raw[1]);
  const scene = toFiniteNumber(raw[2]);
  const a = toFiniteNumber(raw[3]);
  const b = toFiniteNumber(raw[4]);
  const c = toFiniteNumber(raw[5]);
  const flags = toFiniteNumber(raw[6]);
  if (
    tMs === null ||
    kindCode === null ||
    scene === null ||
    a === null ||
    b === null ||
    c === null ||
    flags === null ||
    !Number.isInteger(kindCode) ||
    !Number.isInteger(scene) ||
    !Number.isInteger(flags)
  ) {
    return null;
  }

  const kind = FLIGHT_KIND_NAMES[kindCode] ?? `unknown_${kindCode}`;
  const base = { tMs, kindCode, kind, scene, flags };
  switch (kindCode) {
    case 1:
      return { ...base, tickDeltaMs: a, eligible: (flags & 1) !== 0 };
    case 2:
      return { ...base, watchdogDeltaMs: a, eligible: (flags & 1) !== 0 };
    case 3:
      return {
        ...base,
        intervalMaxMs: a,
        longestNoNewWorldMs: b,
        presentP95Ms: c,
        route: (flags & 9) === 9 ? 'conflict' : (flags & 8) !== 0 ? 'gpu_world' : (flags & 1) !== 0 ? 'visual_only' : 'wgc',
        presentedSerialChanged: (flags & 2) !== 0,
        eligibleForTrigger: (flags & 4) !== 0
      };
    case 4:
      return {
        ...base,
        fps: a,
        maxFrameMs: b,
        longFrames: c,
        admitted: (flags & 1) !== 0
      };
    case 5:
      return {
        ...base,
        panelTag: scene,
        opened: (flags & 1) !== 0 || a === 1
      };
    case 6:
      return {
        ...base,
        phaseCode: scene,
        phase: FREEZE_PHASE_CODES[scene] ?? `phase_${scene}`,
        uiTickAgeMs: a,
        isAnomaly: (flags & 1) !== 0
      };
    default:
      return { ...base, a, b, c };
  }
}

// B01: Canonical short bucket names from frozen Wave 2 spec + wire worst* aliases.
export const AS2_BREAKDOWN_BUCKETS = [
  ['task', 'taskMs', 'worstTaskMs'],
  ['unitsNav', 'unitsNavMs', 'worstUnitsNavMs'],
  ['sceneWave', 'sceneWaveMs', 'worstSceneWaveMs'],
  ['between', 'betweenMs', 'worstBetweenMs'],
  ['fxFlush', 'fxFlushMs', 'worstFxFlushMs'],
  ['renderIdle', 'renderIdleMs', 'worstRenderIdleMs']
];

/**
 * Normalize & strictly validate Wave 2 AS2 v3 6-bucket breakdown (B01):
 * - Preserves as2GameFrame (as well as as2CurrentFrame alias if emitted).
 * - Exposes canonical short bucket keys (taskMs..renderIdleMs) while accepting worst* aliases.
 * - Requires all 6 finite non-negative buckets for structural completeness.
 * - Validates exact unrounded equality: sum === expectedMaxFrameMs (zero tolerance).
 * - Never fabricates frameDomain when omitted.
 */
export function extractAs2Breakdown(raw, expectedMaxFrameMs = null) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;

  const buckets = {};
  const missingBuckets = [];
  let sum = 0;
  let dominantBucket = null;
  let dominantMs = -1;

  for (const [shortName, canonicalKey, aliasKey] of AS2_BREAKDOWN_BUCKETS) {
    const val = toFiniteNumber(raw[canonicalKey] ?? raw[aliasKey]);
    if (val !== null && val >= 0) {
      buckets[canonicalKey] = val;
      sum += val;
      if (val > dominantMs) {
        dominantMs = val;
        dominantBucket = shortName;
      }
    } else {
      buckets[canonicalKey] = null;
      missingBuckets.push(canonicalKey);
    }
  }

  const presentCount = AS2_BREAKDOWN_BUCKETS.length - missingBuckets.length;
  const complete = missingBuckets.length === 0;
  const maxVal = toFiniteNumber(expectedMaxFrameMs);
  const sumMatchesMaxFrame = complete && maxVal !== null ? sum === maxVal : null;
  const valid = complete && sumMatchesMaxFrame === true;

  const as2GameFrame = toFiniteNumber(raw.as2GameFrame ?? raw.as2CurrentFrame ?? raw.currentFrame);
  const as2CurrentFrame = toFiniteNumber(raw.as2CurrentFrame ?? raw.currentFrame);

  return {
    valid,
    complete,
    missingBuckets,
    as2GameFrame,
    as2CurrentFrame,
    as2TimerMs: toFiniteNumber(raw.as2TimerMs ?? raw.timerMs),
    frameDomain: typeof raw.frameDomain === 'string' ? raw.frameDomain : null,
    ...buckets,
    bucketCount: presentCount,
    bucketSumMs: complete ? sum : null,
    dominantBucket: complete ? dominantBucket : null,
    dominantMs: complete && dominantMs >= 0 ? dominantMs : null,
    sumMatchesMaxFrame
  };
}

// H07: Defensive zero-PII path scrubber for free-text fields, source labels, and CLI errors.
const WIN_USER_PATH_RE = /[A-Za-z]:(?:\\\\|\\|\/)Users(?:\\\\|\\|\/)[^\\/\r\n"'<>|]+/gi;
const POSIX_HOME_PATH_RE = /(?:^|(?<=[\s"'(=]))\/(?:Users|home)\/[^/\r\n"'<>|\s]+/g;

export function redactUserPaths(text) {
  if (typeof text !== 'string') return text;
  return text
    .replace(WIN_USER_PATH_RE, '<USERPROFILE>')
    .replace(POSIX_HOME_PATH_RE, '<USERPROFILE>');
}

export function sanitizeSourceLabel(label) {
  if (typeof label !== 'string') return null;
  return redactUserPaths(label);
}

export function formatNum(value, digits = 2, suffix = '') {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'n/a';
  return `${Number(value).toFixed(digits)}${suffix}`;
}

export function formatSigned(value, digits = 2, suffix = '') {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'n/a';
  const sign = value > 0 ? '+' : '';
  return `${sign}${Number(value).toFixed(digits)}${suffix}`;
}

export function formatPctDelta(a, b) {
  if (!isFiniteNumber(a) || !isFiniteNumber(b)) return 'n/a';
  if (a === 0) return b === 0 ? '0.0%' : 'n/a';
  const pct = ((b - a) / Math.abs(a)) * 100;
  const sign = pct > 0 ? '+' : '';
  return `${sign}${pct.toFixed(1)}%`;
}
