// Streaming parser for Profile Log v2 JSONL files (logs/perf-sessions/*.jsonl).
// Resilient to partial/legacy lines, packager_tail_gap synthetic markers, missing fields,
// and exact 64-bit QPC integer extraction (H01).

import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { readPacingFields } from './frame-source.mjs';
import {
  decodeFlightEntry,
  decodeQueueStatusHiWord,
  extractAs2Breakdown,
  extractTopLevelRawIntTokens,
  isFiniteNumber,
  normalizeRunId,
  parseUtcMs,
  redactUserPaths,
  sanitizeSourceLabel,
  toBigIntSafe,
  toFiniteNumber
} from './stats.mjs';

export const PRUNED_BRANCH_KEYS = [
  'prunedSystem', 'prunedSessionMismatch', 'prunedIdentityMismatch', 'prunedTimeMismatch', 'prunedUnverified'
];

function parseTreeCoverage(row) {
  if (row === undefined) return null; // Older logs have no identity checks.
  if (typeof row?.snapshotComplete !== 'boolean' ||
      PRUNED_BRANCH_KEYS.some(key => !Number.isSafeInteger(row[key]) || row[key] < 0)) {
    return { invalid: true };
  }
  return {
    snapshotComplete: row.snapshotComplete,
    ...Object.fromEntries(PRUNED_BRANCH_KEYS.map(key => [key, row[key]]))
  };
}

const QPC_SESSION_KEYS = ['qpcOrigin', 'qpcSessionStart', 'qpcFreq'];

// Exact 30 scalar properties emitted by WorldCompositorController.Diagnostics.cs:510-541 (H07 allowlist).
const PRESENTATION_DIAG_NUM_KEYS = [
  'retainedWorldPreBlit',
  'retainedShakeBlitActive',
  'completed',
  'activeBlitSamples',
  'zeroBypassSamples',
  'worldPreBlitMsTotal',
  'worldPreBlitP50Ms',
  'worldPreBlitP95Ms',
  'worldPreBlitP99Ms',
  'shakeBlitActiveMsTotal',
  'shakeBlitActiveP50Ms',
  'shakeBlitActiveP95Ms',
  'shakeBlitActiveP99Ms',
  'shakeBlitBypassMsTotal',
  'shakeStageCreates',
  'shakeStageAllocFails',
  'shakeStageCreateCpuMsTotal',
  'shakeStageCreateCpuMaxMs',
  'bulletHistoryDraws',
  'bulletBatchesUploaded',
  'bulletUploadBytes',
  'rayDraws',
  'rayBatchesUploaded',
  'rayUploadBytes',
  'wakeFreshSource',
  'wakeHudVersion',
  'wakeShake',
  'wakeFrozenPresenceOnly',
  'wakeOther'
];

function sanitizePresentationDiag(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : null
  };
  for (const key of PRESENTATION_DIAG_NUM_KEYS) {
    out[key] = toFiniteNumber(raw[key]);
  }
  return out;
}

export function createEmptySessionParseResult(sourceLabel = null) {
  return {
    source: sanitizeSourceLabel(sourceLabel),
    lineCount: 0,
    parsedCount: 0,
    malformedLines: 0,
    schemaVersion: null,
    sessionStart: null,
    sessionHeader: null,
    sessionEnd: null,
    sessionTruncated: [],
    packagerTailGaps: [],
    eventCounts: Object.create(null),
    writeSeqMin: null,
    writeSeqMax: null,
    writeSeqGaps: 0,
    invalidWriteSeq: 0,
    invalidEnvelopes: 0,
    boundaryErrors: 0,
    _justSawTailGap: false,
    tMsMin: null,
    tMsMax: null,
    utcMin: null,
    utcMax: null,
    spans: [],
    marks: [],
    counterFlushes: [],
    teardownSpans: [],
    renderSamples: [],
    perfSamples: [],
    renderScheduleRequests: [],
    renderSchedulePresented: [],
    compositorTimings: [],
    nativePacing: { batches: 0, mode: null, invalid: false },
    processResources: [],
    audioCounters: [],
    freezeProbes: [],
    flightRecorderDumps: []
  };
}

function getEventTimeMs(row) {
  const tMs = toFiniteNumber(row.tMs);
  if (tMs !== null) return tMs;
  const elapsed = toFiniteNumber(row.elapsedMs);
  return elapsed !== null ? elapsed : null;
}

function updateTimelineBounds(result, row) {
  const tMs = getEventTimeMs(row);
  if (tMs !== null) {
    if (result.tMsMin === null || tMs < result.tMsMin) result.tMsMin = tMs;
    if (result.tMsMax === null || tMs > result.tMsMax) result.tMsMax = tMs;
  }
  const utcMs = parseUtcMs(row.utc);
  if (utcMs !== null) {
    if (result.utcMin === null || utcMs < result.utcMin) result.utcMin = utcMs;
    if (result.utcMax === null || utcMs > result.utcMax) result.utcMax = utcMs;
  }
  const seq = row.writeSeq;
  const previous = result.writeSeqMax ?? 0;
  if (!Number.isSafeInteger(seq) || seq <= previous) {
    result.invalidWriteSeq++;
  } else {
    if (!result._justSawTailGap) result.writeSeqGaps += seq - previous - 1;
    result.writeSeqMin ??= seq;
    result.writeSeqMax = seq;
  }
  result._justSawTailGap = false;
}

function parseQpcField(rawTokens, row, key) {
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

function ingestEvent(result, row, rawLine) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) {
    result.malformedLines++;
    return;
  }
  const event = typeof row.event === 'string' ? row.event : null;
  if (!event) {
    result.malformedLines++;
    return;
  }

  result.parsedCount++;
  result.eventCounts[event] = (result.eventCounts[event] ?? 0) + 1;
  if (result.schemaVersion === null && isFiniteNumber(row.v)) {
    result.schemaVersion = row.v;
  }

  // Synthetic packager_tail_gap line has no envelope timestamps or writeSeq.
  if (event === 'packager_tail_gap') {
    result.packagerTailGaps.push({
      line: result.lineCount,
      truncatedBytes: toFiniteNumber(row.truncatedBytes) ?? 0
    });
    result._justSawTailGap = true;
    return;
  }

  // Check every envelope. A valid header alone cannot exclude concatenated
  // sessions, a missing middle segment or another run spliced into the tail.
  const runId = normalizeRunId(row.runId);
  if (row.v !== 2 || !runId || (result.sessionStart && result.sessionStart.runId !== runId)) {
    result.invalidEnvelopes++;
  }
  if (result.sessionEnd || (event === 'session_start') !== (result.parsedCount === 1) ||
      (event === 'session_header' && result.sessionHeader)) {
    result.boundaryErrors++;
  }
  updateTimelineBounds(result, row);
  const tMs = getEventTimeMs(row);

  switch (event) {
    case 'session_start': {
      const rawTokens = extractTopLevelRawIntTokens(rawLine, QPC_SESSION_KEYS);
      const qpcOrigin = parseQpcField(rawTokens, row, 'qpcOrigin');
      const qpcSessionStart = parseQpcField(rawTokens, row, 'qpcSessionStart');
      const qpcFreq = parseQpcField(rawTokens, row, 'qpcFreq');
      result.sessionStart = {
        schema: typeof row.schema === 'string' ? row.schema : null,
        v: toFiniteNumber(row.v),
        runId: normalizeRunId(row.runId),
        rawRunId: typeof row.runId === 'string' ? row.runId : null,
        sessionId: typeof row.sessionId === 'string' ? row.sessionId : null,
        utc: typeof row.utc === 'string' ? row.utc : null,
        utcOrigin: typeof row.utcOrigin === 'string' ? row.utcOrigin : null,
        qpcOrigin: qpcOrigin.value,
        qpcSessionStart: qpcSessionStart.value,
        qpcFreq: qpcFreq.value,
        qpcPrecisionLost:
          qpcOrigin.precisionLost || qpcSessionStart.precisionLost || qpcFreq.precisionLost,
        pid: toFiniteNumber(row.pid),
        is64BitProcess: typeof row.is64BitProcess === 'boolean' ? row.is64BitProcess : null,
        is64BitOS: typeof row.is64BitOS === 'boolean' ? row.is64BitOS : null,
        processorCount: toFiniteNumber(row.processorCount),
        coreMvid: typeof row.coreMvid === 'string' ? row.coreMvid : null,
        coreFileVersion: typeof row.coreFileVersion === 'string' ? row.coreFileVersion : null,
        buildIdentity: typeof row.buildIdentity === 'string' ? row.buildIdentity : null,
        buildIdentityReason: typeof row.buildIdentityReason === 'string' ? row.buildIdentityReason : null,
        quotaOvershootBytes: toFiniteNumber(row.quotaOvershootBytes) ?? 0,
        tMs
      };
      break;
    }

    case 'session_header':
      result.sessionHeader = {
        tMs,
        utc: typeof row.utc === 'string' ? row.utc : null,
        runId: normalizeRunId(row.runId),
        runtimeMode: typeof row.runtimeMode === 'string' ? row.runtimeMode : null,
        backendMode: typeof row.backendMode === 'string' ? row.backendMode : null,
        gpuRoot: typeof row.gpuRoot === 'boolean' ? row.gpuRoot : null,
        invalidGpuRoot: Object.hasOwn(row, 'gpuRoot') && typeof row.gpuRoot !== 'boolean',
        ...readPacingFields(row),
        compositorRoute: typeof row.compositorRoute === 'string' ? row.compositorRoute : null,
        payloadClosureHash: typeof row.payloadClosureHash === 'string' ? row.payloadClosureHash : null,
        coreSha256: typeof row.coreSha256 === 'string' ? row.coreSha256 : null,
        webViewVersion: typeof row.webViewVersion === 'string' ? row.webViewVersion : null,
        gpuPreferenceMode: typeof row.gpuPreferenceMode === 'string' ? row.gpuPreferenceMode : null,
        flashPlayerLeaf: typeof row.flashPlayerLeaf === 'string' ? row.flashPlayerLeaf : null,
        flashPlayerIs64Bit:
          typeof row.flashPlayerIs64Bit === 'boolean' ? row.flashPlayerIs64Bit : null,
        panelTimingEnabled:
          typeof row.panelTimingEnabled === 'boolean' ? row.panelTimingEnabled : null,
        hudProfileRequested:
          typeof row.hudProfileRequested === 'boolean' ? row.hudProfileRequested : null,
        profileDeepRequested:
          typeof row.profileDeepRequested === 'boolean' ? row.profileDeepRequested : null,
        triggerEnabled: typeof row.triggerEnabled === 'boolean' ? row.triggerEnabled : null,
        directVisualCombatFxSuppressed:
          typeof row.directVisualCombatFxSuppressed === 'boolean'
            ? row.directVisualCombatFxSuppressed
            : null
      };
      break;

    case 'session_truncated':
      result.sessionTruncated.push({
        tMs,
        utc: typeof row.utc === 'string' ? row.utc : null,
        reason: typeof row.reason === 'string' ? row.reason : null,
        bytesWritten: toFiniteNumber(row.bytesWritten),
        maxFileBytes: toFiniteNumber(row.maxFileBytes)
      });
      break;

    case 'session_end':
      result.sessionEnd = {
        hasLossCounters: typeof row.truncated === 'boolean' &&
          Number.isSafeInteger(row.droppedAfterCap) && row.droppedAfterCap >= 0 &&
          ['normalOverflow', 'priorityOverflow', 'closingDropped', 'serializeFailed']
            .every(key => Number.isSafeInteger(row.drops?.[key]) && row.drops[key] >= 0),
        tMs,
        utc: typeof row.utc === 'string' ? row.utc : null,
        reason: typeof row.reason === 'string' ? row.reason : null,
        bytesWritten: toFiniteNumber(row.bytesWritten),
        truncated: typeof row.truncated === 'boolean' ? row.truncated : null,
        droppedAfterCap: toFiniteNumber(row.droppedAfterCap) ?? 0,
        drops:
          row.drops && typeof row.drops === 'object'
            ? {
                normalOverflow: toFiniteNumber(row.drops.normalOverflow) ?? 0,
                priorityOverflow: toFiniteNumber(row.drops.priorityOverflow) ?? 0,
                closingDropped: toFiniteNumber(row.drops.closingDropped) ?? 0,
                serializeFailed: toFiniteNumber(row.drops.serializeFailed) ?? 0
              }
            : null
      };
      break;

    case 'span':
      result.spans.push({
        tMs,
        utc: typeof row.utc === 'string' ? row.utc : null,
        tier: toFiniteNumber(row.tier),
        name: typeof row.name === 'string' ? row.name : '',
        durationMs: toFiniteNumber(row.durationMs),
        detail: typeof row.detail === 'string' ? redactUserPaths(row.detail) : null
      });
      break;

    case 'mark':
      result.marks.push({
        tMs,
        utc: typeof row.utc === 'string' ? row.utc : null,
        tier: toFiniteNumber(row.tier),
        name: typeof row.name === 'string' ? row.name : '',
        detail: typeof row.detail === 'string' ? redactUserPaths(row.detail) : null
      });
      break;

    case 'counter_flush':
      result.counterFlushes.push({
        tMs,
        utc: typeof row.utc === 'string' ? row.utc : null,
        reason: typeof row.reason === 'string' ? row.reason : null,
        counters: row.counters && typeof row.counters === 'object' ? { ...row.counters } : {},
        drops:
          row.drops && typeof row.drops === 'object'
            ? {
                normalOverflow: toFiniteNumber(row.drops.normalOverflow) ?? 0,
                priorityOverflow: toFiniteNumber(row.drops.priorityOverflow) ?? 0,
                closingDropped: toFiniteNumber(row.drops.closingDropped) ?? 0,
                serializeFailed: toFiniteNumber(row.drops.serializeFailed) ?? 0
              }
            : null
      });
      break;

    case 'teardown_span':
      result.teardownSpans.push({
        tMs,
        utc: typeof row.utc === 'string' ? row.utc : null,
        tid: toFiniteNumber(row.tid),
        component: typeof row.component === 'string' ? row.component : 'unknown',
        phase: typeof row.phase === 'string' ? row.phase : 'unknown',
        durationMs: toFiniteNumber(row.durationMs),
        clean: typeof row.clean === 'boolean' ? row.clean : null,
        errorType: typeof row.errorType === 'string' ? row.errorType : null,
        detail: typeof row.detail === 'string' ? redactUserPaths(row.detail) : null
      });
      break;

    case 'render_sample': {
      const maxFrameMs = toFiniteNumber(row.maxFrameMs);
      const hasRawBreakdown =
        row.as2Breakdown !== null &&
        row.as2Breakdown !== undefined &&
        typeof row.as2Breakdown === 'object' &&
        !Array.isArray(row.as2Breakdown);
      result.renderSamples.push({
        tMs,
        utc: typeof row.utc === 'string' ? row.utc : null,
        scene: toFiniteNumber(row.scene),
        seq: toFiniteNumber(row.seq),
        fps: toFiniteNumber(row.fps),
        frames: toFiniteNumber(row.frames),
        durationMs: toFiniteNumber(row.durationMs),
        longFrames: toFiniteNumber(row.longFrames),
        maxFrameMs,
        quality: typeof row.quality === 'string' ? row.quality : null,
        renderTier: toFiniteNumber(row.renderTier),
        command: toFiniteNumber(row.command),
        admitted: typeof row.admitted === 'boolean' ? row.admitted : null,
        gate: typeof row.gate === 'string' ? row.gate : null,
        recoveryMs: toFiniteNumber(row.recoveryMs),
        as2Breakdown: hasRawBreakdown ? extractAs2Breakdown(row.as2Breakdown, maxFrameMs) : null
      });
      break;
    }

    case 'perf_sample':
      result.perfSamples.push({
        tMs,
        utc: typeof row.utc === 'string' ? row.utc : null,
        frameDomain: typeof row.frameDomain === 'string' ? row.frameDomain : null,
        sourceFrameAvailable:
          typeof row.sourceFrameAvailable === 'boolean' ? row.sourceFrameAvailable : null,
        as2SampleFrame: toFiniteNumber(row.as2SampleFrame),
        sourceScene: toFiniteNumber(row.sourceScene),
        sourceFps: toFiniteNumber(row.sourceFps),
        acceptedFps: toFiniteNumber(row.acceptedFps),
        sampleAgeMs: toFiniteNumber(row.sampleAgeMs),
        frameIngressAgeMs: toFiniteNumber(row.frameIngressAgeMs),
        transportAgeMs: toFiniteNumber(row.transportAgeMs),
        sampleRejectReason: typeof row.sampleRejectReason === 'string' ? row.sampleRejectReason : null,
        paused: typeof row.paused === 'boolean' ? row.paused : null,
        foreground: typeof row.foreground === 'boolean' ? row.foreground : null,
        surfaceGate: typeof row.surfaceGate === 'boolean' ? row.surfaceGate : null,
        connected: typeof row.connected === 'boolean' ? row.connected : null,
        sessionSampleSequence: toFiniteNumber(row.sessionSampleSequence)
      });
      break;

    case 'render_schedule_request':
      result.renderScheduleRequests.push({
        tMs,
        command: toFiniteNumber(row.command),
        scene: toFiniteNumber(row.scene),
        targetStage: toFiniteNumber(row.targetStage),
        targetHeight: toFiniteNumber(row.targetHeight),
        targetQuality: typeof row.targetQuality === 'string' ? row.targetQuality : null,
        targetEffectLevel: toFiniteNumber(row.targetEffectLevel),
        reason: typeof row.reason === 'string' ? row.reason : null
      });
      break;

    case 'render_schedule_presented':
      result.renderSchedulePresented.push({
        tMs,
        command: toFiniteNumber(row.command),
        actualStage: toFiniteNumber(row.actualStage),
        actualHeight: toFiniteNumber(row.actualHeight),
        actualQuality: typeof row.actualQuality === 'string' ? row.actualQuality : null,
        actualEffectLevel: toFiniteNumber(row.actualEffectLevel),
        sourceWidth: toFiniteNumber(row.sourceWidth),
        sourceHeight: toFiniteNumber(row.sourceHeight),
        reason: typeof row.reason === 'string' ? row.reason : null
      });
      break;

    case 'gpu_pacing': {
      // Keep bounded evidence, not a second copy of every frame.
      const p = result.nativePacing;
      const mode = row.mode === 'baseline' || row.mode === 'arrival' ? row.mode : null;
      if (p.batches && p.mode !== mode) p.invalid = true;
      if (!mode || !Array.isArray(row.samples) || !row.samples.length ||
          row.samples.some(s => !Array.isArray(s) || s.length !== 16 || !Number.isSafeInteger(s[3]) ||
            s[3] < 0 || s[3] > 63 || Boolean(s[3] & 32) !== (mode === 'arrival'))) p.invalid = true;
      p.mode = mode;
      p.batches++;
      break;
    }

    case 'compositor_timing': {
      const counters = {};
      for (const key of ['sourceMode', 'gapRoute', 'wgcSessionAttempts', 'wgcFrames', 'wgcConsumed',
        'gpuFrames', 'gpuConsumed', 'gpuDiscarded', 'sourceGeneration', 'sourceSequence',
        'sourceFallbacks', 'sourceFailures', 'captureGeneration', 'sourceReason', 'casStage']) {
        counters[key] = Number.isSafeInteger(row[key]) && row[key] >= 0 ? row[key] : null;
      }
      const hasExplicitFlag = typeof row.worldGapAvailable === 'boolean';
      const worldGapAvailable = hasExplicitFlag
        ? row.worldGapAvailable
        : toFiniteNumber(row.longestNoNewWorldMs) !== null ||
          toFiniteNumber(row.sessionLongestNoNewWorldMs) !== null;

      result.compositorTimings.push({
        ...counters,
        casEnabled: typeof row.casEnabled === 'boolean' ? row.casEnabled : null,
        casSharpness: isFiniteNumber(row.casSharpness) ? row.casSharpness : null,
        feedbackEnabled: typeof row.feedbackEnabled === 'boolean' ? row.feedbackEnabled : null,
        feedbackHistoryValid: typeof row.feedbackHistoryValid === 'boolean' ? row.feedbackHistoryValid : null,
        feedbackHistoryWeight: isFiniteNumber(row.feedbackHistoryWeight) ? row.feedbackHistoryWeight : null,
        tMs,
        utc: typeof row.utc === 'string' ? row.utc : null,
        compositorRoute: typeof row.compositorRoute === 'string' ? row.compositorRoute : null,
        scene: toFiniteNumber(row.scene),
        ready: typeof row.ready === 'boolean' ? row.ready : null,
        advancing: typeof row.advancing === 'boolean' ? row.advancing : null,
        received: toFiniteNumber(row.received),
        presented: toFiniteNumber(row.presented),
        superseded: toFiniteNumber(row.superseded),
        cpuReadbacks: toFiniteNumber(row.cpuReadbacks),
        width: toFiniteNumber(row.width),
        height: toFiniteNumber(row.height),
        outputWidth: toFiniteNumber(row.outputWidth),
        outputHeight: toFiniteNumber(row.outputHeight),
        count: toFiniteNumber(row.count),
        intervalCount: toFiniteNumber(row.intervalCount),
        freshCount: toFiniteNumber(row.freshCount),
        intervalP50Ms: toFiniteNumber(row.intervalP50Ms),
        intervalP95Ms: toFiniteNumber(row.intervalP95Ms),
        intervalP99Ms: toFiniteNumber(row.intervalP99Ms),
        intervalMaxMs: toFiniteNumber(row.intervalMaxMs),
        submitP95Ms: toFiniteNumber(row.submitP95Ms),
        presentP95Ms: toFiniteNumber(row.presentP95Ms),
        freshAgeP95Ms: toFiniteNumber(row.freshAgeP95Ms),
        lastPresentAgeMs: toFiniteNumber(row.lastPresentAgeMs),
        sourceFrameAgeMs: toFiniteNumber(row.sourceFrameAgeMs),
        worldGapAvailable,
        freshWorldFrames: worldGapAvailable ? toFiniteNumber(row.freshWorldFrames) : null,
        repeatPresents: worldGapAvailable ? toFiniteNumber(row.repeatPresents) : null,
        longestNoNewWorldMs: worldGapAvailable ? toFiniteNumber(row.longestNoNewWorldMs) : null,
        sessionLongestNoNewWorldMs: worldGapAvailable
          ? toFiniteNumber(row.sessionLongestNoNewWorldMs)
          : null,
        currentNoNewWorldMs: worldGapAvailable ? toFiniteNumber(row.currentNoNewWorldMs) : null,
        noNewWorldOver67: worldGapAvailable ? toFiniteNumber(row.noNewWorldOver67) : null,
        noNewWorldOver100: worldGapAvailable ? toFiniteNumber(row.noNewWorldOver100) : null,
        noNewWorldOver250: worldGapAvailable ? toFiniteNumber(row.noNewWorldOver250) : null,
        excess67MsTotal: worldGapAvailable ? toFiniteNumber(row.excess67MsTotal) : null,
        rasterUploads: toFiniteNumber(row.rasterUploads),
        rasterUploadedBytes: toFiniteNumber(row.rasterUploadedBytes),
        physicalScanoutVerified:
          typeof row.physicalScanoutVerified === 'boolean' ? row.physicalScanoutVerified : false,
        hudCostEffective: typeof row.hudCostEffective === 'boolean' ? row.hudCostEffective : false,
        presentationDiag: sanitizePresentationDiag(row.presentationDiag)
      });
      break;
    }

    case 'process_resources': {
      const sys = row.system && typeof row.system === 'object' ? row.system : {};
      const clr = row.clr && typeof row.clr === 'object' ? row.clr : {};
      const totals = row.totals && typeof row.totals === 'object' ? row.totals : {};
      const processes = Array.isArray(row.processes)
        ? row.processes
            .filter(p => p && typeof p === 'object')
            .map(p => ({
              role: typeof p.role === 'string' ? p.role : 'child',
              image: typeof p.image === 'string' ? p.image : '',
              pid: toFiniteNumber(p.pid),
              ppid: toFiniteNumber(p.ppid),
              is64Bit: typeof p.is64Bit === 'boolean' ? p.is64Bit : null,
              wsBytes: toFiniteNumber(p.wsBytes),
              privateBytes: toFiniteNumber(p.privateBytes),
              handleCount: toFiniteNumber(p.handleCount),
              gdiHandles: toFiniteNumber(p.gdiHandles),
              userHandles: toFiniteNumber(p.userHandles),
              pageFaultsTotal: toFiniteNumber(p.pageFaultsTotal),
              pageFaultsDelta: toFiniteNumber(p.pageFaultsDelta),
              cpuPct: toFiniteNumber(p.cpuPct),
              // W3-1 additive WebView2 ownership attribution (null on Wave 1/2 logs & non-webview2 rows).
              webview2Owner: typeof p.webview2Owner === 'string' ? p.webview2Owner : null,
              lineageStatus: typeof p.lineageStatus === 'string' ? p.lineageStatus : null
            }))
        : [];
      result.processResources.push({
        tMs,
        treeCoverage: parseTreeCoverage(row.treeCoverage),
        utc: typeof row.utc === 'string' ? row.utc : null,
        system: {
          availPhysBytes: toFiniteNumber(sys.availPhysBytes),
          totalPhysBytes: toFiniteNumber(sys.totalPhysBytes),
          commitTotalBytes: toFiniteNumber(sys.commitTotalBytes),
          commitLimitBytes: toFiniteNumber(sys.commitLimitBytes)
        },
        clr: {
          gcGen0: toFiniteNumber(clr.gcGen0),
          gcGen1: toFiniteNumber(clr.gcGen1),
          gcGen2: toFiniteNumber(clr.gcGen2),
          gcHeapBytes: toFiniteNumber(clr.gcHeapBytes),
          gcPauseMs: toFiniteNumber(clr.gcPauseMs),
          threadPoolThreads: toFiniteNumber(clr.threadPoolThreads),
          threadPoolPending: toFiniteNumber(clr.threadPoolPending)
        },
        processes,
        totals: {
          count: toFiniteNumber(totals.count) ?? processes.length,
          wsBytes: toFiniteNumber(totals.wsBytes),
          privateBytes: toFiniteNumber(totals.privateBytes),
          handleCount: toFiniteNumber(totals.handleCount),
          gdiHandles: toFiniteNumber(totals.gdiHandles),
          userHandles: toFiniteNumber(totals.userHandles),
          pageFaultsDelta: toFiniteNumber(totals.pageFaultsDelta),
          cpuPct: toFiniteNumber(totals.cpuPct),
          // W3-1 additive simultaneous tree MiB & WebView2 ownership rollups.
          totalPrivMiB: toFiniteNumber(totals.totalPrivMiB),
          totalWsMiB: toFiniteNumber(totals.totalWsMiB),
          webview2Count: toFiniteNumber(totals.webview2Count),
          webview2CoreCount: toFiniteNumber(totals.webview2CoreCount),
          webview2PlayerCount: toFiniteNumber(totals.webview2PlayerCount),
          webview2UnknownCount: toFiniteNumber(totals.webview2UnknownCount),
          webview2PrivateBytes: toFiniteNumber(totals.webview2PrivateBytes),
          webview2CorePrivateBytes: toFiniteNumber(totals.webview2CorePrivateBytes),
          webview2PlayerPrivateBytes: toFiniteNumber(totals.webview2PlayerPrivateBytes),
          webview2UnknownPrivateBytes: toFiniteNumber(totals.webview2UnknownPrivateBytes),
          webview2WsBytes: toFiniteNumber(totals.webview2WsBytes),
          webview2CoreWsBytes: toFiniteNumber(totals.webview2CoreWsBytes),
          webview2PlayerWsBytes: toFiniteNumber(totals.webview2PlayerWsBytes),
          webview2UnknownWsBytes: toFiniteNumber(totals.webview2UnknownWsBytes),
          webview2PrivMiB: toFiniteNumber(totals.webview2PrivMiB),
          webview2CorePrivMiB: toFiniteNumber(totals.webview2CorePrivMiB),
          webview2PlayerPrivMiB: toFiniteNumber(totals.webview2PlayerPrivMiB),
          webview2UnknownPrivMiB: toFiniteNumber(totals.webview2UnknownPrivMiB),
          webview2WsMiB: toFiniteNumber(totals.webview2WsMiB),
          webview2CoreWsMiB: toFiniteNumber(totals.webview2CoreWsMiB),
          webview2PlayerWsMiB: toFiniteNumber(totals.webview2PlayerWsMiB),
          webview2UnknownWsMiB: toFiniteNumber(totals.webview2UnknownWsMiB),
          webview2IncompletePrivateCount: toFiniteNumber(totals.webview2IncompletePrivateCount),
          webview2IncompleteWsCount: toFiniteNumber(totals.webview2IncompleteWsCount)
        }
      });
      break;
    }

    case 'audio_counters':
      result.audioCounters.push({
        tMs,
        utc: typeof row.utc === 'string' ? row.utc : null,
        ready: typeof row.ready === 'boolean' ? row.ready : null,
        audioReadyGeneration: toFiniteNumber(row.audioReadyGeneration),
        deviceGeneration: toFiniteNumber(row.deviceGeneration),
        loadedSfx: toFiniteNumber(row.loadedSfx),
        failedSfx: toFiniteNumber(row.failedSfx),
        overrides: toFiniteNumber(row.overrides),
        bgmPlaying: typeof row.bgmPlaying === 'boolean' ? row.bgmPlaying : null,
        sfxPlayed: toFiniteNumber(row.sfxPlayed),
        sfxPlayedDelta: toFiniteNumber(row.sfxPlayedDelta),
        sfxThrottled: toFiniteNumber(row.sfxThrottled),
        sfxStartFailure: toFiniteNumber(row.sfxStartFailure),
        sfxRecoveryDrops: toFiniteNumber(row.sfxRecoveryDrops),
        sfxPreReadyDrops: toFiniteNumber(row.sfxPreReadyDrops),
        sfxStaleGenDrops: toFiniteNumber(row.sfxStaleGenDrops),
        sfxUnknownId: toFiniteNumber(row.sfxUnknownId),
        bgmClipCount: toFiniteNumber(row.bgmClipCount),
        sfxClipCount: toFiniteNumber(row.sfxClipCount),
        bgmDeviceInterruptCount: toFiniteNumber(row.bgmDeviceInterruptCount),
        sfxDeviceInterruptCount: toFiniteNumber(row.sfxDeviceInterruptCount),
        bgmFrameCount: toFiniteNumber(row.bgmFrameCount),
        sfxFrameCount: toFiniteNumber(row.sfxFrameCount),
        meterSemantics: typeof row.meterSemantics === 'string' ? row.meterSemantics : null
      });
      break;

    case 'freeze_probe': {
      const sc = row.silentCounters && typeof row.silentCounters === 'object' ? row.silentCounters : null;
      result.freezeProbes.push({
        tMs,
        utc: typeof row.utc === 'string' ? row.utc : null,
        tid: toFiniteNumber(row.tid),
        phase: typeof row.phase === 'string' ? row.phase : 'unknown',
        ticketId: toFiniteNumber(row.ticketId),
        uiTickAgeMs: toFiniteNumber(row.uiTickAgeMs),
        probeRttMs: toFiniteNumber(row.probeRttMs),
        probePendingMs: toFiniteNumber(row.probePendingMs),
        queueStatusHiWord: toFiniteNumber(row.queueStatusHiWord),
        queueStatusDecoded: decodeQueueStatusHiWord(row.queueStatusHiWord),
        dirtyGuardian: typeof row.dirtyGuardian === 'boolean' ? row.dirtyGuardian : null,
        dirtyWorld: typeof row.dirtyWorld === 'boolean' ? row.dirtyWorld : null,
        dirtyWebOverlay: typeof row.dirtyWebOverlay === 'boolean' ? row.dirtyWebOverlay : null,
        foregroundPid: toFiniteNumber(row.foregroundPid),
        foregroundOwnedByCore:
          typeof row.foregroundOwnedByCore === 'boolean' ? row.foregroundOwnedByCore : null,
        sessionForegroundOwnership:
          typeof row.sessionForegroundOwnership === 'string'
            ? row.sessionForegroundOwnership
            : 'Unknown',
        rawAppActive: typeof row.rawAppActive === 'boolean' ? row.rawAppActive : null,
        presentationActive:
          typeof row.presentationActive === 'boolean' ? row.presentationActive : null,
        minimized: typeof row.minimized === 'boolean' ? row.minimized : null,
        inDeactivateDebounce:
          typeof row.inDeactivateDebounce === 'boolean' ? row.inDeactivateDebounce : null,
        sessionDrift: typeof row.sessionDrift === 'boolean' ? row.sessionDrift : null,
        rawNotificationDrift:
          typeof row.rawNotificationDrift === 'boolean' ? row.rawNotificationDrift : null,
        recoveryCover: typeof row.recoveryCover === 'boolean' ? row.recoveryCover : null,
        recoveryWaiting: typeof row.recoveryWaiting === 'boolean' ? row.recoveryWaiting : null,
        recoveryWaitReason:
          typeof row.recoveryWaitReason === 'string' ? row.recoveryWaitReason : null,
        // W3-2 additive passive cover/timer/transition fields (#130; nullable on Wave 1/2 logs).
        recoveryCoverAgeMs: toFiniteNumber(row.recoveryCoverAgeMs),
        lastCompositorTickAgeMs: toFiniteNumber(row.lastCompositorTickAgeMs),
        recoveryDemand: typeof row.recoveryDemand === 'boolean' ? row.recoveryDemand : null,
        transitionActive: typeof row.transitionActive === 'boolean' ? row.transitionActive : null,
        transitionPhase: typeof row.transitionPhase === 'string' ? row.transitionPhase : null,
        lastTransitionTimerTickAgeMs: toFiniteNumber(row.lastTransitionTimerTickAgeMs),
        silentCounters: sc
          ? {
              delta: sc.delta && typeof sc.delta === 'object' ? { ...sc.delta } : null,
              total: sc.total && typeof sc.total === 'object' ? { ...sc.total } : null
            }
          : null
      });
      break;
    }

    case 'flight_recorder_dump': {
      const rawEntries = Array.isArray(row.entries) ? row.entries : [];
      const decodedEntries = [];
      let invalidEntries = 0;
      for (const rawEntry of rawEntries) {
        const decoded = decodeFlightEntry(rawEntry);
        if (decoded) decodedEntries.push(decoded);
        else invalidEntries++;
      }
      const declaredEntryCount = toFiniteNumber(row.entryCount);
      result.flightRecorderDumps.push({
        tMs,
        utc: typeof row.utc === 'string' ? row.utc : null,
        trigger: typeof row.trigger === 'string' ? row.trigger : 'unknown',
        triggerValueMs: toFiniteNumber(row.triggerValueMs),
        thresholdMs: toFiniteNumber(row.thresholdMs),
        dumpSeq: toFiniteNumber(row.dumpSeq),
        suppressedCount: toFiniteNumber(row.suppressedCount) ?? 0,
        requestedWindowSec: toFiniteNumber(row.requestedWindowSec),
        actualSpanSec: toFiniteNumber(row.actualSpanSec),
        overwrittenEntries: toFiniteNumber(row.overwrittenEntries) ?? 0,
        declaredEntryCount,
        entryCount: decodedEntries.length,
        invalidEntries,
        entries: decodedEntries
      });
      break;
    }

    default:
      break;
  }
}

export async function parseSessionStream(readable, sourceLabel = null) {
  const result = createEmptySessionParseResult(sourceLabel);
  const rl = createInterface({ input: readable, crlfDelay: Infinity });
  for await (const rawLine of rl) {
    result.lineCount++;
    const line = rawLine.replace(/^\uFEFF/, '').trim();
    if (!line) continue;
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      result.malformedLines++;
      continue;
    }
    ingestEvent(result, obj, line);
  }
  return result;
}

export async function parseSessionFile(filePath) {
  const stream = createReadStream(filePath, { encoding: 'utf8' });
  return parseSessionStream(stream, filePath);
}

export async function parseSessionText(text, sourceLabel = '<memory>') {
  const stream = Readable.from([text]);
  return parseSessionStream(stream, sourceLabel);
}

/**
 * Lightweight header-only scan for ZIP inventory without retaining full event arrays (H05).
 */
export function probeSessionTextHeader(text) {
  let runId = null;
  let parsedEvents = 0;
  let packagerTailGaps = 0;
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/^\uFEFF/, '').trim();
    if (!line) continue;
    if (line.includes('"packager_tail_gap"')) {
      try {
        const obj = JSON.parse(line);
        if (obj?.event === 'packager_tail_gap') packagerTailGaps++;
        if (typeof obj?.event === 'string') parsedEvents++;
      } catch {
        // ignore
      }
      continue;
    }
    if (i < 5 && runId === null) {
      try {
        const obj = JSON.parse(line);
        if (typeof obj?.event === 'string') {
          parsedEvents++;
          if (obj.event === 'session_start' || obj.event === 'session_header') {
            const norm = normalizeRunId(obj.runId);
            if (norm) runId = norm;
          }
        }
      } catch {
        // ignore
      }
    } else if (line.startsWith('{') && line.endsWith('}')) {
      parsedEvents++;
    }
  }
  return { runId, parsedEvents, packagerTailGaps };
}
