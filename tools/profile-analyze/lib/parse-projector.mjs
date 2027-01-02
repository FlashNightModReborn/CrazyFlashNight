// Streaming parser & strict QPC/runId correlator for swf2es projector-*.log sidecar streams.
// Matches landed tools/swf2es-dev-host/Projector.cs, AsyncTraceWriter.cs, DevStorage.cs,
// VisualScene.cs, player/player.mjs, and player/profiling.mjs.

import { createReadStream, promises as fs } from 'node:fs';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { readPacingFields } from './frame-source.mjs';
import path from 'node:path';
import {
  computeQpcElapsedMs,
  extractTopLevelRawIntTokens,
  normalizeRunId,
  parseUtcMs,
  redactUserPaths,
  round,
  sanitizeSourceLabel,
  toBigIntSafe,
  toFiniteNumber
} from './stats.mjs';

const LINE_TS_RE = /^(\d{4}-\d{2}-\d{2}T\S+)\s+(.*)$/;
const HOST_HEADER_RE = /^swf2es-([.\d]+)\s+Git host route=([a-zA-Z0-9_-]+)$/;
const WEBVIEW_VER_RE = /^WebView2\s+([0-9.]+)$/;
const QPC_ANCHOR_KEYS = ['qpcOrigin', 'qpcFreq', 'localQpcTicks', 'localQpcFreq'];

function parseKvTokens(payload) {
  const out = Object.create(null);
  const re = /([A-Za-z0-9_]+)=([^\s]+)/g;
  let m;
  while ((m = re.exec(payload)) !== null) {
    out[m[1]] = m[2];
  }
  return out;
}

function parseBoolToken(val) {
  if (typeof val !== 'string') return null;
  const low = val.toLowerCase();
  if (low === 'true') return true;
  if (low === 'false') return false;
  return null;
}

function parseAnchorQpcField(rawTokens, row, key) {
  if (rawTokens && typeof rawTokens[key] === 'string') {
    return { value: toBigIntSafe(rawTokens[key]), precisionLost: false };
  }
  const parsed = row[key];
  if (parsed === null || parsed === undefined) {
    return { value: null, precisionLost: false };
  }
  const bi = toBigIntSafe(parsed);
  if (bi !== null) return { value: bi, precisionLost: false };
  return { value: null, precisionLost: typeof parsed === 'number' && Number.isFinite(parsed) };
}

function normalizeBitmapSnapshot(raw) {
  if (!raw || typeof raw !== 'object') return null;
  // G3-07: Require finite numeric decodes instead of fabricating 0 on an empty {} bucket.
  const normBucket = b => {
    if (!b || typeof b !== 'object') return null;
    const decodes = toFiniteNumber(b.decodes);
    if (decodes === null) return null;
    return {
      decodes,
      totalMs: toFiniteNumber(b.totalMs) ?? 0,
      maxMs: toFiniteNumber(b.maxMs) ?? 0,
      over33: toFiniteNumber(b.over33) ?? 0,
      over100: toFiniteNumber(b.over100) ?? 0,
      errors: toFiniteNumber(b.errors) ?? 0
    };
  };

  return {
    decodedImageScope: typeof raw.decodedImageScope === 'string' ? raw.decodedImageScope : null,
    startupDecodedUncovered:
      typeof raw.startupDecodedUncovered === 'boolean' ? raw.startupDecodedUncovered : null,
    libraries: toFiniteNumber(raw.libraries),
    decodedBitmapCount: toFiniteNumber(raw.decodedBitmapCount),
    decodedBitmapBytes: toFiniteNumber(raw.decodedBitmapBytes),
    pendingLateCount: toFiniteNumber(raw.pendingLateCount),
    lateDecodedCount: toFiniteNumber(raw.lateDecodedCount),
    // W3-4 additive late-decode disambiguation counters (#131; null on Wave 1/2 logs).
    lateDecodedObserved: toFiniteNumber(raw.lateDecodedObserved),
    lateDecodeHookedCalls: toFiniteNumber(raw.lateDecodeHookedCalls),
    lateDecodedBeforeHook: toFiniteNumber(raw.lateDecodedBeforeHook),
    lateDecodedUnwrappedDelta: toFiniteNumber(raw.lateDecodedUnwrappedDelta),
    window: normBucket(raw.window),
    total: normBucket(raw.total)
  };
}

// DiagnosticPackager inserts a plain Core-style event between timestamped
// projector records. A gap is conclusive even if its byte count is unknown.
function recordTailGap(result, row) {
  if (row?.event !== 'packager_tail_gap') return false;
  result.packagerTailGapCount++;
  const bytes = row.truncatedBytes;
  const sum = result.packagerTailGapBytes;
  result.packagerTailGapBytes =
    sum !== null && Number.isSafeInteger(bytes) && bytes >= 0 && Number.isSafeInteger(sum + bytes)
      ? sum + bytes : null;
  return true;
}

export function createEmptyProjectorParseResult(sourceLabel = null) {
  return {
    source: sanitizeSourceLabel(sourceLabel),
    lineCount: 0,
    malformedJsonLines: 0,
    packagerTailGapCount: 0,
    packagerTailGapBytes: 0,
    hostHeaders: [],
    playerStarts: [],
    gpuPublisher: [],
    gpuRootEvents: [],
    webViewVersions: [],
    profileAnchor: null,
    profileAnchors: [],
    devSettings: [],
    probes: [],
    phaseProfiles: [],
    phaseProfileSeqGaps: 0,
    phaseProfileSeqOutOfOrder: 0,
    phaseProfileDroppedRows: 0,
    oversizedEvents: [],
    storageWrites: [],
    storageReadErrors: [],
    storageSlowReads: [],
    shutdownEvents: [],
    logStats: null,
    receiptLossEvents: [],
    visualHeartbeats: [],
    errors: [],
    utcStepBackwardCount: 0,
    utcMin: null,
    utcMax: null
  };
}

export async function parseProjectorStream(readable, sourceLabel = null) {
  const result = createEmptyProjectorParseResult(sourceLabel);
  const rl = createInterface({ input: readable, crlfDelay: Infinity });
  let prevUtcMs = null;
  let lastPhaseSeq = null;

  for await (const rawLine of rl) {
    result.lineCount++;
    const cleaned = rawLine.replace(/^\uFEFF/, '').trim();
    if (!cleaned) continue;

    let utc = null;
    let utcMs = null;
    let payload = cleaned;
    const tsMatch = cleaned.match(LINE_TS_RE);
    if (tsMatch) {
      utc = tsMatch[1];
      utcMs = parseUtcMs(utc);
      payload = tsMatch[2].trim();
    }

    if (utcMs !== null) {
      if (result.utcMin === null || utcMs < result.utcMin) result.utcMin = utcMs;
      if (result.utcMax === null || utcMs > result.utcMax) result.utcMax = utcMs;
      // AsyncTraceWriter preempts telemetry with receipts (flush interval 250ms),
      // so only flag backward UTC jumps exceeding 2000ms as genuine clock steps.
      if (prevUtcMs !== null && utcMs < prevUtcMs - 2000) {
        result.utcStepBackwardCount++;
      }
      prevUtcMs = utcMs;
    }

    const headerMatch = payload.match(HOST_HEADER_RE);
    if (headerMatch) {
      result.hostHeaders.push({ utc, utcMs, version: headerMatch[1], route: headerMatch[2] });
      continue;
    }

    const wvMatch = payload.match(WEBVIEW_VER_RE);
    if (wvMatch) {
      result.webViewVersions.push(wvMatch[1]);
      continue;
    }

    if (payload.startsWith('event=')) {
      const kv = parseKvTokens(payload);
      const ev = kv.event;
      if (ev === 'dev_gpu_world') {
        result.gpuPublisher.push({
          utc, state: kv.state, adapter: /^\d+$/.test(kv.adapter) ? kv.adapter : null,
          hr: toFiniteNumber(kv.hr), format: toFiniteNumber(kv.format),
          received: toFiniteNumber(kv.received), published: toFiniteNumber(kv.published),
          dropped: toFiniteNumber(kv.dropped), replaced: toFiniteNumber(kv.replaced)
        });
      } else if (ev === 'dev_gpu_root') {
        result.gpuRootEvents.push({
          utc, state: kv.state, visible: parseBoolToken(kv.visible),
          unparented: kv.parent === '0'
        });
      } else if (ev === 'dev_storage') {
        const entry = {
          utc,
          utcMs,
          tMs: null,
          id: toFiniteNumber(kv.id),
          op: kv.op ?? null,
          result: kv.result ?? null,
          sha256: kv.sha256 ?? null,
          bytes: toFiniteNumber(kv.bytes),
          elapsedMs: toFiniteNumber(kv.elapsed)
        };
        // H04: DevStorage.cs:109 emits event=dev_storage op=read result=unconfirmed on read failures.
        if (entry.op === 'read') {
          result.storageReadErrors.push(entry);
        } else {
          result.storageWrites.push(entry);
        }
      } else if (ev === 'dev_storage_read') {
        result.storageSlowReads.push({
          utc,
          utcMs,
          tMs: null,
          result: kv.result ?? null,
          bytes: toFiniteNumber(kv.bytes),
          elapsedMs: toFiniteNumber(kv.elapsed)
        });
      } else if (ev === 'dev_projector_shutdown') {
        result.shutdownEvents.push({
          utc,
          utcMs,
          tMs: null,
          phase: kv.phase ?? null,
          id: kv.id ?? null,
          clean: parseBoolToken(kv.clean),
          elapsedMs: toFiniteNumber(kv.elapsed),
          attempts: toFiniteNumber(kv.attempts),
          verified: toFiniteNumber(kv.verified),
          storageErrors: toFiniteNumber(kv.storageErrors),
          visualHudFault: parseBoolToken(kv.visualHudFault),
          exitCode: toFiniteNumber(kv.exitCode ?? kv.code)
        });
      } else if (ev === 'dev_projector_log_stats') {
        result.logStats = {
          utc,
          utcMs,
          receiptDrops: toFiniteNumber(kv.receiptDrops) ?? 0,
          receiptWriteFailures: toFiniteNumber(kv.receiptWriteFailures) ?? 0,
          receiptFlushUncertain: toFiniteNumber(kv.receiptFlushUncertain) ?? 0,
          telemetryDrops: toFiniteNumber(kv.telemetryDrops) ?? 0,
          byteDrops: toFiniteNumber(kv.byteDrops) ?? 0,
          closingDrops: toFiniteNumber(kv.closingDrops) ?? 0,
          ioFailure: parseBoolToken(kv.ioFailure) ?? false,
          incomplete: parseBoolToken(kv.incomplete) ?? false
        };
      } else if (ev === 'dev_projector_receipt_loss') {
        result.receiptLossEvents.push({
          utc,
          utcMs,
          count: toFiniteNumber(kv.count) ?? 0,
          queueDrops: toFiniteNumber(kv.queueDrops) ?? 0,
          writeFailures: toFiniteNumber(kv.writeFailures) ?? 0,
          flushUncertain: toFiniteNumber(kv.flushUncertain) ?? 0,
          ioFailure: parseBoolToken(kv.ioFailure) ?? false,
          incomplete: parseBoolToken(kv.incomplete) ?? true
        });
      } else if (ev === 'dev_log_oversized' || ev === 'dev_phase_profile') {
        if (ev === 'dev_log_oversized' || kv.result === 'oversized') {
          result.oversizedEvents.push({
            utc,
            utcMs,
            event: ev,
            type: kv.type ?? 'phase-profile',
            length: toFiniteNumber(kv.length)
          });
        }
      } else if (ev === 'dev_visual_heartbeat') {
        result.visualHeartbeats.push({
          utc,
          utcMs,
          enabled: parseBoolToken(kv.enabled),
          frames: toFiniteNumber(kv.frames),
          skipped: toFiniteNumber(kv.skipped),
          bytes: toFiniteNumber(kv.bytes),
          elapsedMs: toFiniteNumber(kv.elapsedMs),
          error: kv.error ?? null
        });
      }
      continue;
    }

    if (!payload.startsWith('{')) continue;

    let row;
    try {
      row = JSON.parse(payload);
    } catch {
      result.malformedJsonLines++;
      continue;
    }
    if (!row || typeof row !== 'object') {
      result.malformedJsonLines++;
      continue;
    }

    if (recordTailGap(result, row)) continue;
    switch (row.type) {
      case 'profile-anchor': {
        const rawTokens = extractTopLevelRawIntTokens(payload, QPC_ANCHOR_KEYS);
        const qpcOrigin = parseAnchorQpcField(rawTokens, row, 'qpcOrigin');
        const qpcFreq = parseAnchorQpcField(rawTokens, row, 'qpcFreq');
        const localQpcTicks = parseAnchorQpcField(rawTokens, row, 'localQpcTicks');
        const localQpcFreq = parseAnchorQpcField(rawTokens, row, 'localQpcFreq');
        const anchorObj = {
          utc,
          utcMs,
          v: toFiniteNumber(row.v),
          runId: normalizeRunId(row.runId),
          rawRunId: typeof row.runId === 'string' ? row.runId : null,
          pid: toFiniteNumber(row.pid),
          parentPid: toFiniteNumber(row.parentPid),
          route: typeof row.route === 'string' ? row.route : null,
          gpuRoot: !Object.hasOwn(row, 'gpuRoot') ? undefined : typeof row.gpuRoot === 'boolean' ? row.gpuRoot : null,
          qpcOrigin: qpcOrigin.value,
          qpcFreq: qpcFreq.value,
          localQpcTicks: localQpcTicks.value,
          localQpcFreq: localQpcFreq.value,
          qpcPrecisionLost:
            qpcOrigin.precisionLost ||
            qpcFreq.precisionLost ||
            localQpcTicks.precisionLost ||
            localQpcFreq.precisionLost,
          utcOrigin: typeof row.utcOrigin === 'string' ? row.utcOrigin : null
        };
        result.profileAnchors.push(anchorObj);
        if (result.profileAnchor === null) result.profileAnchor = anchorObj;
        break;
      }

      case 'log':
        if (typeof row.message === 'string' && /^swf2es\s+\S+\s+started\b/.test(row.message))
          result.playerStarts.push(/^swf2es\s+([\d.]+)\s+started\b/.exec(row.message)?.[1] ?? null);
        break;
      case 'dev-settings':
        result.devSettings.push({
          playerVersion: !Object.hasOwn(row, 'playerVersion') ? undefined :
            typeof row.playerVersion === 'string' && /^[\d.]{1,24}$/.test(row.playerVersion) ? row.playerVersion : null,
          utc,
          utcMs,
          tMs: null,
          runId: normalizeRunId(row.runId),
          rawRunId: typeof row.runId === 'string' ? row.runId : null,
          parentPid: toFiniteNumber(row.parentPid),
          imageDecoding: typeof row.imageDecoding === 'string' ? row.imageDecoding : null,
          imagesAtUse: typeof row.imagesAtUse === 'boolean' ? row.imagesAtUse : null,
          drawer: typeof row.drawer === 'string' ? row.drawer : null,
          autoDrawerReady:
            typeof row.autoDrawerReady === 'boolean' ? row.autoDrawerReady : null,
          phaseProfile: typeof row.phaseProfile === 'boolean' ? row.phaseProfile : null,
          visual: typeof row.visual === 'boolean' ? row.visual : null,
          // Older WGC and visible GPU players omit false flags. Never coerce malformed flags.
          gpuWorld: !Object.hasOwn(row, 'gpuWorld') ? false : typeof row.gpuWorld === 'boolean' ? row.gpuWorld : null,
          gpuRoot: !Object.hasOwn(row, 'gpuRoot') ? false : typeof row.gpuRoot === 'boolean' ? row.gpuRoot : null,
          ...readPacingFields(row),
          deProfile: typeof row.deProfile === 'boolean' ? row.deProfile : null,
          skipUnchanged: typeof row.skipUnchanged === 'boolean' ? row.skipUnchanged : null
        });
        break;

      case 'probe':
        result.probes.push({
          utc,
          utcMs,
          tMs: null,
          loaded: row.loaded === true,
          final: row.final === true,
          visible: typeof row.visible === 'boolean' ? row.visible : null,
          frame: toFiniteNumber(row.frame),
          steps: toFiniteNumber(row.steps),
          draws: toFiniteNumber(row.draws),
          bufferWidth: toFiniteNumber(row.bufferWidth),
          bufferHeight: toFiniteNumber(row.bufferHeight),
          quality: typeof row.quality === 'string' ? row.quality : null,
          requestedSamples: toFiniteNumber(row.requestedSamples),
          texture: typeof row.texture === 'boolean' ? row.texture : null,
          gpuRoot: !Object.hasOwn(row, 'gpuRoot') ? undefined : typeof row.gpuRoot === 'boolean' ? row.gpuRoot : null,
          requested: toFiniteNumber(row.requested),
          skippedGpu: toFiniteNumber(row.skippedGpu),
          displayBitmapCount: toFiniteNumber(row.displayBitmapCount),
          displayBitmapBytes: toFiniteNumber(row.displayBitmapBytes),
          bitmaps: normalizeBitmapSnapshot(row.bitmaps),
          interpolationEnabled:
            typeof row.interpolationEnabled === 'boolean' ? row.interpolationEnabled : null,
          errors: toFiniteNumber(row.errors) ?? 0,
          storageErrors: toFiniteNumber(row.storageErrors) ?? 0
        });
        break;

      case 'phase-profile': {
        // M01: Track previous observed sequence number so [1, 3, 4] counts 1 gap instead of 2.
        const seq = toFiniteNumber(row.seq);
        if (seq !== null && Number.isInteger(seq) && seq >= 1) {
          if (lastPhaseSeq === null) {
            if (seq > 1) result.phaseProfileSeqGaps += seq - 1;
            lastPhaseSeq = seq;
          } else if (seq > lastPhaseSeq + 1) {
            result.phaseProfileSeqGaps += seq - lastPhaseSeq - 1;
            lastPhaseSeq = seq;
          } else if (seq <= lastPhaseSeq) {
            result.phaseProfileSeqOutOfOrder++;
          } else {
            lastPhaseSeq = seq;
          }
        }
        const dropped = toFiniteNumber(row.dropped) ?? 0;
        result.phaseProfileDroppedRows += dropped;
        result.phaseProfiles.push({
          utc,
          utcMs,
          tMs: null,
          version: toFiniteNumber(row.version),
          seq,
          originMs: toFiniteNumber(row.originMs),
          windowBeginMs: toFiniteNumber(row.windowBeginMs),
          windowEndMs: toFiniteNumber(row.windowEndMs),
          stages: row.stages && typeof row.stages === 'object' ? row.stages : null,
          cache: row.cache && typeof row.cache === 'object' ? row.cache : null,
          dropped,
          fields: Array.isArray(row.fields) ? row.fields : null,
          rows: Array.isArray(row.rows) ? row.rows : [],
          bitmaps: normalizeBitmapSnapshot(row.bitmaps)
        });
        break;
      }

      case 'error':
        result.errors.push({
          utc,
          utcMs,
          tMs: null,
          message: typeof row.message === 'string' ? redactUserPaths(row.message) : 'error'
        });
        break;

      default:
        break;
    }
  }

  return result;
}

export async function parseProjectorFile(filePath) {
  const stream = createReadStream(filePath, { encoding: 'utf8' });
  return parseProjectorStream(stream, filePath);
}

export async function parseProjectorText(text, sourceLabel = '<memory>') {
  const stream = Readable.from([text]);
  return parseProjectorStream(stream, sourceLabel);
}

/**
 * Inspect all runIds present in a projector log (anchor + all dev-settings receipts) (B03).
 */
export function inspectProjectorRunIds(projector) {
  if (!projector) return { uniqueRunIds: [], hasConflict: false, missingInSomeReceipts: false };
  const ids = new Set();
  let missingInSomeReceipts = false;

  for (const a of projector.profileAnchors ?? (projector.profileAnchor ? [projector.profileAnchor] : [])) {
    if (a.runId) ids.add(a.runId);
    else missingInSomeReceipts = true;
  }
  for (const d of projector.devSettings ?? []) {
    if (d.runId) ids.add(d.runId);
    else missingInSomeReceipts = true;
  }

  const uniqueRunIds = [...ids];
  return {
    uniqueRunIds,
    hasConflict: uniqueRunIds.length > 1,
    missingInSomeReceipts
  };
}

/**
 * Align projector events onto the Core session's monotonic tMs / QPC timeline (B03 + H01 + H02).
 * Only assigns qpc_aligned when runId agrees, Core QPC origin/freq are present and positive,
 * and anchor origin/freq/localFreq match Core identically without precision loss.
 */
export function alignProjectorTimeline(session, projector) {
  if (!projector) {
    return {
      attached: false,
      status: 'not_attached',
      runIdMatch: null,
      sessionRunId: null,
      projectorRunId: null,
      projectorRunIdConflict: false,
      anchorPresent: false,
      qpcAligned: false,
      anchorTMs: null,
      clockDriftMs: null,
      utcStepBackwardCount: 0,
      warnings: []
    };
  }

  const warnings = [];
  const sessionStart = session?.sessionStart ?? null;
  const sessionHeader = session?.sessionHeader ?? null;
  const sessionRunId = sessionStart?.runId ?? sessionHeader?.runId ?? null;
  const anchor = projector.profileAnchor;

  // B03: Check ALL projector runIds (anchors + all dev-settings receipts) and Core internal consistency.
  const projIdInfo = inspectProjectorRunIds(projector);
  const projectorRunId = projIdInfo.uniqueRunIds.length === 1 ? projIdInfo.uniqueRunIds[0] : null;
  const projectorRunIdConflict = projIdInfo.hasConflict;
  const coreRunIdConflict = Boolean(
    sessionStart?.runId && sessionHeader?.runId && sessionStart.runId !== sessionHeader.runId
  );

  if (projectorRunIdConflict) {
    warnings.push(
      `projector internal runId conflict across receipts: ${projIdInfo.uniqueRunIds.join(', ')}`
    );
  }
  if (coreRunIdConflict) {
    warnings.push(
      `session internal runId conflict: start=${sessionStart.runId} header=${sessionHeader.runId}`
    );
  }

  let runIdMatch = null;
  if (projectorRunIdConflict || coreRunIdConflict) {
    runIdMatch = false;
  } else if (sessionRunId && projectorRunId) {
    runIdMatch = sessionRunId === projectorRunId && !projIdInfo.missingInSomeReceipts;
    if (sessionRunId !== projectorRunId) {
      warnings.push(`runId mismatch: session=${sessionRunId} projector=${projectorRunId}`);
    } else if (projIdInfo.missingInSomeReceipts) {
      warnings.push('projector runId missing in at least one profile-anchor or dev-settings receipt');
    }
  } else if (sessionRunId && !projectorRunId) {
    runIdMatch = false;
    warnings.push('projector missing valid 32-hex runId');
  } else if (!sessionRunId) {
    runIdMatch = false;
    warnings.push('session missing valid 32-hex Core runId');
  }

  const sessionOriginUtcMs =
    parseUtcMs(sessionStart?.utcOrigin) ?? parseUtcMs(sessionStart?.utc) ?? session?.utcMin ?? null;

  let status = 'unaligned';
  let qpcAligned = false;
  let anchorTMs = null;
  let anchorUtcMs = null;
  let clockDriftMs = null;

  const allAnchors =
    projector.profileAnchors && projector.profileAnchors.length > 0
      ? projector.profileAnchors
      : anchor
        ? [anchor]
        : [];

  if (sessionStart?.qpcPrecisionLost) {
    warnings.push('session_start QPC integer precision lost');
  }
  if (allAnchors.some(a => a.qpcPrecisionLost)) {
    warnings.push('projector profile-anchor QPC integer precision lost');
  }

  // H02: Validate QPC domain consistency across ALL parsed profile-anchors BEFORE allowing alignment or UTC fallback.
  let anchorInternalQpcConflict = false;
  let anchorNonPositiveFreq = false;
  let anchorCoreQpcConflict = false;
  for (let i = 0; i < allAnchors.length; i++) {
    const a = allAnchors[i];
    if ((a.qpcFreq !== null && a.qpcFreq <= 0n) || (a.localQpcFreq !== null && a.localQpcFreq <= 0n)) {
      anchorNonPositiveFreq = true;
    }
    if (a.qpcFreq !== null && a.localQpcFreq !== null && a.localQpcFreq !== a.qpcFreq) {
      anchorInternalQpcConflict = true;
    }
    if (i > 0) {
      if (a.qpcOrigin !== allAnchors[0].qpcOrigin || a.qpcFreq !== allAnchors[0].qpcFreq) {
        anchorInternalQpcConflict = true;
      }
    }
    if (sessionStart?.qpcOrigin !== null && sessionStart?.qpcOrigin !== undefined && a.qpcOrigin !== null) {
      if (a.qpcOrigin !== sessionStart.qpcOrigin) anchorCoreQpcConflict = true;
    }
    if (sessionStart?.qpcFreq !== null && sessionStart?.qpcFreq !== undefined && a.qpcFreq !== null) {
      if (a.qpcFreq !== sessionStart.qpcFreq) anchorCoreQpcConflict = true;
    }
  }

  if (runIdMatch === false) {
    status = 'rejected_runid_mismatch';
  } else if (anchorNonPositiveFreq || anchorInternalQpcConflict || anchorCoreQpcConflict) {
    if (anchorNonPositiveFreq) {
      warnings.push('rejected_qpc_mismatch: non-positive QPC frequency in profile-anchor');
    }
    if (anchorInternalQpcConflict) {
      warnings.push('rejected_qpc_mismatch: inconsistent QPC origin/frequency across profile-anchor(s)');
    }
    if (anchorCoreQpcConflict) {
      warnings.push('rejected_qpc_mismatch: QPC origin/frequency differs between session_start and projector profile-anchor');
    }
    status = 'rejected_qpc_mismatch';
  } else if (!anchor) {
    warnings.push('missing_anchor: projector log has no QPC profile-anchor; falling back to UTC');
    status = sessionOriginUtcMs !== null ? 'utc_fallback_missing_anchor' : 'unaligned_missing_anchor';
  } else if (
    anchor.qpcOrigin === null ||
    anchor.qpcFreq === null ||
    anchor.localQpcTicks === null ||
    anchor.utcMs === null ||
    allAnchors.some(a => a.qpcPrecisionLost)
  ) {
    warnings.push('profile-anchor present but missing valid QPC ticks, frequency, or UTC timestamp');
    status = sessionOriginUtcMs !== null ? 'utc_fallback_incomplete_anchor' : 'unaligned_incomplete_anchor';
  } else if (
    sessionStart?.qpcOrigin === null ||
    sessionStart?.qpcOrigin === undefined ||
    sessionStart?.qpcFreq === null ||
    sessionStart?.qpcFreq === undefined ||
    sessionStart.qpcFreq <= 0n ||
    sessionStart.qpcPrecisionLost
  ) {
    warnings.push('missing Core session_start QPC origin/frequency; cannot verify shared QPC domain');
    status = sessionOriginUtcMs !== null ? 'utc_fallback_missing_core_qpc' : 'unaligned_missing_core_qpc';
  } else {
    anchorTMs = computeQpcElapsedMs(anchor.localQpcTicks, anchor.qpcOrigin, anchor.qpcFreq);
    anchorUtcMs = anchor.utcMs;
    if (anchorTMs !== null && anchorUtcMs !== null) {
      qpcAligned = true;
      status = 'qpc_aligned';
      const refOriginUtc = parseUtcMs(anchor.utcOrigin) ?? sessionOriginUtcMs;
      if (refOriginUtc !== null) {
        const utcDeltaMs = anchorUtcMs - refOriginUtc;
        clockDriftMs = round(utcDeltaMs - anchorTMs, 3);
        if (Math.abs(clockDriftMs) > 500) {
          warnings.push(`clock_drift_detected: UTC vs QPC delta=${clockDriftMs}ms (>500ms)`);
        }
      }
    } else {
      warnings.push('unable to compute QPC elapsed ms from anchor');
      status = 'utc_fallback_incomplete_anchor';
    }
  }

  if (projector.utcStepBackwardCount > 0) {
    warnings.push(`projector UTC clock stepped backward ${projector.utcStepBackwardCount} time(s)`);
  }

  const projectUtcToTMs = utcMs => {
    if (utcMs === null) return null;
    if (qpcAligned && anchorTMs !== null && anchorUtcMs !== null) {
      return round(anchorTMs + (utcMs - anchorUtcMs), 3);
    }
    if (!status.startsWith('rejected_') && sessionOriginUtcMs !== null) {
      return round(utcMs - sessionOriginUtcMs, 3);
    }
    return null;
  };

  for (const list of [
    projector.devSettings,
    projector.probes,
    projector.phaseProfiles,
    projector.storageWrites,
    projector.storageReadErrors,
    projector.storageSlowReads,
    projector.shutdownEvents,
    projector.errors
  ]) {
    for (const item of list) {
      item.tMs = projectUtcToTMs(item.utcMs);
    }
  }

  return {
    attached: true,
    status,
    runIdMatch,
    sessionRunId,
    projectorRunId,
    projectorRunIdConflict,
    anchorPresent: anchor !== null,
    qpcAligned,
    anchorTMs,
    clockDriftMs,
    utcStepBackwardCount: projector.utcStepBackwardCount,
    warnings
  };
}

/**
 * Quickly scan the first ~80 lines of a projector-*.log to extract runId(s) & route
 * without reading multi-megabyte phase-profile tails (B03: inspects BOTH anchor & dev-settings).
 */
export async function probeProjectorHeader(filePath) {
  const stream = createReadStream(filePath, { encoding: 'utf8' });
  const rl = createInterface({ input: stream, crlfDelay: Infinity });
  const runIds = new Set();
  let lines = 0;
  let route = null;
  let firstUtcMs = null;

  try {
    for await (const rawLine of rl) {
      lines++;
      const cleaned = rawLine.replace(/^\uFEFF/, '').trim();
      if (!cleaned) continue;
      const tsMatch = cleaned.match(LINE_TS_RE);
      const payload = tsMatch ? tsMatch[2].trim() : cleaned;
      if (firstUtcMs === null && tsMatch) firstUtcMs = parseUtcMs(tsMatch[1]);
      const hm = payload.match(HOST_HEADER_RE);
      if (hm && !route) route = hm[2];
      if (payload.startsWith('{')) {
        try {
          const obj = JSON.parse(payload);
          if (obj?.type === 'profile-anchor' || obj?.type === 'dev-settings') {
            const norm = normalizeRunId(obj.runId);
            if (norm) runIds.add(norm);
            if (typeof obj.route === 'string' && !route) route = obj.route;
          }
        } catch {
          // ignore
        }
      }
      if (lines >= 80) break;
    }
  } finally {
    rl.close();
    stream.destroy();
  }

  const uniqueRunIds = [...runIds];
  return {
    filePath,
    runId: uniqueRunIds.length === 1 ? uniqueRunIds[0] : null,
    hasRunIdConflict: uniqueRunIds.length > 1,
    route,
    firstUtcMs
  };
}

/**
 * Lightweight header scan of projector text for ZIP inventory (H05).
 */
export function probeProjectorTextHeader(text) {
  const lines = text.split(/\r?\n/);
  const runIds = new Set();
  let route = null;
  const maxHeaderLines = Math.min(lines.length, 80);
  const gaps = { packagerTailGapCount: 0, packagerTailGapBytes: 0 };
  for (let i = 0; i < lines.length; i++) {
    if (i >= maxHeaderLines && !lines[i].includes('"packager_tail_gap"')) continue;
    const cleaned = lines[i].replace(/^\uFEFF/, '').trim();
    if (!cleaned) continue;
    const tsMatch = cleaned.match(LINE_TS_RE);
    const payload = tsMatch ? tsMatch[2].trim() : cleaned;
    const hm = payload.match(HOST_HEADER_RE);
    if (hm && !route) route = hm[2];
    if (payload.startsWith('{')) {
      try {
        const obj = JSON.parse(payload);
        if (recordTailGap(gaps, obj) || i >= maxHeaderLines) continue;
        if (obj?.type === 'profile-anchor' || obj?.type === 'dev-settings') {
          const norm = normalizeRunId(obj.runId);
          if (norm) runIds.add(norm);
          if (typeof obj.route === 'string' && !route) route = obj.route;
        }
      } catch {
        // ignore
      }
    }
  }
  const uniqueRunIds = [...runIds];
  return {
    runId: uniqueRunIds.length === 1 ? uniqueRunIds[0] : null,
    hasRunIdConflict: uniqueRunIds.length > 1,
    route,
    ...gaps,
    lines: lines.length
  };
}

/**
 * Auto-discover a matching projector-*.log for a perf-session file using normalized Core runId.
 */
export async function discoverMatchingProjectorLog(sessionFilePath, runId, extraDirs = []) {
  const targetRunId = normalizeRunId(runId);
  if (!targetRunId) return { path: null, searchedDirs: [], candidatesScanned: 0, matchedPaths: [] };

  const baseDir = path.dirname(path.resolve(sessionFilePath));
  const candidateDirs = [
    ...extraDirs.map(d => path.resolve(d)),
    baseDir,
    path.resolve(baseDir, '..', 'swf2es-dev'),
    path.resolve(baseDir, '..', '..', 'tmp', 'swf2es-dev', 'profile')
  ];

  const seenDirs = new Set();
  const searchedDirs = [];
  const matches = [];
  let candidatesScanned = 0;

  for (const dir of candidateDirs) {
    const key = dir.toLowerCase();
    if (seenDirs.has(key)) continue;
    seenDirs.add(key);

    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    searchedDirs.push(dir);

    for (const ent of entries) {
      if (!ent.isFile()) continue;
      if (!/^projector-.*\.log$/i.test(ent.name)) continue;
      const fullPath = path.join(dir, ent.name);
      candidatesScanned++;
      try {
        const meta = await probeProjectorHeader(fullPath);
        if (!meta.hasRunIdConflict && meta.runId === targetRunId) {
          matches.push(meta);
        }
      } catch {
        // ignore unreadable sibling
      }
    }
  }

  if (matches.length === 0) {
    return { path: null, searchedDirs, candidatesScanned, matchedPaths: [] };
  }

  matches.sort((a, b) => {
    const ta = a.firstUtcMs ?? 0;
    const tb = b.firstUtcMs ?? 0;
    if (tb !== ta) return tb - ta;
    return a.filePath.localeCompare(b.filePath);
  });

  return {
    path: matches[0].filePath,
    searchedDirs,
    candidatesScanned,
    matchedPaths: matches.map(m => m.filePath)
  };
}
