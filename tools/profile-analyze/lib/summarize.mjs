// Builds the 5-section diagnostic summary from parsed Profile Log v2 + aligned Projector streams,
// plus a concise, human-readable CLI formatter.

import {
  AS2_BREAKDOWN_BUCKETS,
  MIB,
  bytesToMiB,
  computeTrajectory,
  formatNum,
  isFiniteNumber,
  round,
  sanitizeSourceLabel,
  summarizeDistribution
} from './stats.mjs';
import { PRUNED_BRANCH_KEYS } from './parse-session.mjs';
import { alignProjectorTimeline } from './parse-projector.mjs';
import { frameSourceEvidence, readPacingFields, formatPacing } from './frame-source.mjs';

// H03: Return null counts when the sample population is empty so missing data never becomes 0.
function summarizeRenderWindow(samples) {
  if (samples.length === 0) {
    return {
      samples: 0,
      frames: null,
      durationMs: null,
      durationSec: null,
      weightedFps: null,
      fps: summarizeDistribution([], 2),
      maxFrameMs: summarizeDistribution([], 2),
      over67Samples: null,
      over100Samples: null,
      over250Samples: null,
      longFramesTotal: null
    };
  }
  let totalFrames = 0;
  let totalDurationMs = 0;
  let over67 = 0;
  let over100 = 0;
  let over250 = 0;
  let longFramesTotal = 0;
  const fpsVals = [];
  const maxVals = [];

  for (const s of samples) {
    if (isFiniteNumber(s.fps)) fpsVals.push(s.fps);
    if (isFiniteNumber(s.frames) && isFiniteNumber(s.durationMs) && s.durationMs > 0) {
      totalFrames += s.frames;
      totalDurationMs += s.durationMs;
    }
    if (isFiniteNumber(s.maxFrameMs)) {
      maxVals.push(s.maxFrameMs);
      if (s.maxFrameMs >= 67) over67++;
      if (s.maxFrameMs >= 100) over100++;
      if (s.maxFrameMs >= 250) over250++;
    }
    if (isFiniteNumber(s.longFrames) && s.longFrames > 0) {
      longFramesTotal += s.longFrames;
    }
  }

  return {
    samples: samples.length,
    frames: totalDurationMs > 0 ? totalFrames : null,
    durationMs: totalDurationMs || null,
    durationSec: round(totalDurationMs / 1000, 2),
    weightedFps: totalDurationMs > 0 ? round((totalFrames * 1000) / totalDurationMs, 2) : null,
    fps: summarizeDistribution(fpsVals, 2),
    maxFrameMs: summarizeDistribution(maxVals, 2),
    over67Samples: over67,
    over100Samples: over100,
    over250Samples: over250,
    longFramesTotal
  };
}

function inspectDevSettingsReceipts(projector) {
  const list = projector?.devSettings ?? [];
  if (list.length === 0) {
    return {
      present: false,
      count: 0,
      hasConflict: false,
      conflictFields: [],
      runId: null,
      imageDecoding: null,
      imagesAtUse: null,
      drawer: null,
      autoDrawerReady: null,
      phaseProfile: null,
      visual: null,
      gpuWorld: null,
      gpuRoot: null,
      deProfile: null,
      skipUnchanged: null
    };
  }
  const first = list[0];
  const compareKeys = [
    'runId',
    'imageDecoding',
    'imagesAtUse',
    'drawer',
    'autoDrawerReady',
    'phaseProfile',
    'visual',
    'gpuWorld',
    'gpuRoot',
    'rootPace', 'gpuPacing', 'paceStats', 'rootController',
    'deProfile',
    'skipUnchanged'
  ];
  const conflictFields = [];
  for (const key of compareKeys) {
    for (let i = 1; i < list.length; i++) {
      if (list[i][key] !== first[key]) {
        conflictFields.push(key);
        break;
      }
    }
  }
  return {
    present: true,
    count: list.length,
    hasConflict: conflictFields.length > 0,
    conflictFields,
    runId: first.runId,
    imageDecoding: first.imageDecoding,
    imagesAtUse: first.imagesAtUse,
    drawer: first.drawer,
    autoDrawerReady: first.autoDrawerReady,
    phaseProfile: first.phaseProfile,
    visual: first.visual,
    gpuWorld: first.gpuWorld,
    gpuRoot: first.gpuRoot,
    ...readPacingFields(first),
    deProfile: first.deProfile,
    skipUnchanged: first.skipUnchanged
  };
}

function summarizeHeaderAndIdentity(session, projector, alignment) {
  const start = session.sessionStart;
  const hdr = session.sessionHeader;
  const end = session.sessionEnd;
  const devSettings = inspectDevSettingsReceipts(projector);
  const lastFlushDrops =
    session.counterFlushes.length > 0
      ? session.counterFlushes[session.counterFlushes.length - 1].drops
      : null;

  const drops = end?.drops ?? lastFlushDrops ?? null;
  const compositorRouteFromTiming =
    session.compositorTimings.find(c => c.compositorRoute)?.compositorRoute ?? null;
  const projectorRoute =
    projector?.hostHeaders?.[0]?.route ?? projector?.profileAnchor?.route ?? null;

  const durationSec =
    session.tMsMin !== null && session.tMsMax !== null && session.tMsMax >= session.tMsMin
      ? round((session.tMsMax - session.tMsMin) / 1000, 2)
      : session.utcMin !== null && session.utcMax !== null && session.utcMax >= session.utcMin
        ? round((session.utcMax - session.utcMin) / 1000, 2)
        : null;

  const tailGapBytes = session.packagerTailGaps.reduce((acc, g) => acc + (g.truncatedBytes || 0), 0);

  // M08: Distinguish complete vs incomplete vs unknown (missing final log_stats).
  let projectorIntegrity = null;
  if (projector) {
    const receiptLossCount = projector.receiptLossEvents.reduce((s, e) => s + e.count, 0);
    const hasFinalLogStats = projector.logStats !== null;
    const stats = projector.logStats;
    const isIncomplete = Boolean(projector.packagerTailGapCount > 0 || stats?.incomplete || stats?.ioFailure || stats?.receiptDrops ||
      stats?.receiptWriteFailures || stats?.receiptFlushUncertain || projector.receiptLossEvents.length > 0);
    const completenessStatus = isIncomplete
      ? 'incomplete'
      : hasFinalLogStats
        ? 'complete'
        : 'unknown_no_final_stats';
    projectorIntegrity = {
      lineCount: projector.lineCount,
      malformedJsonLines: projector.malformedJsonLines,
      packagerTailGapCount: projector.packagerTailGapCount,
      packagerTailGapBytes: projector.packagerTailGapBytes,
      oversizedEvents: projector.oversizedEvents.length,
      phaseProfileSeqGaps: projector.phaseProfileSeqGaps,
      phaseProfileSeqOutOfOrder: projector.phaseProfileSeqOutOfOrder,
      phaseProfileDroppedRows: projector.phaseProfileDroppedRows,
      hasFinalLogStats,
      completenessStatus,
      logStats: projector.logStats,
      receiptLossCount,
      telemetryDrops: projector.logStats?.telemetryDrops ?? null,
      byteDrops: projector.logStats?.byteDrops ?? null,
      closingDrops: projector.logStats?.closingDrops ?? null,
      incomplete: isIncomplete,
      errors: projector.errors.length
    };
  }

  // B03: Core runId MUST come strictly from Core session events, never backfilled by projector.
  // Independently detect Core runId conflicts between session_start and session_header.
  const coreRunIdConflict = Boolean(start?.runId && hdr?.runId && start.runId !== hdr.runId);
  const coreRunId = coreRunIdConflict ? null : (start?.runId ?? hdr?.runId ?? null);

  return {
    source: sanitizeSourceLabel(session.source),
    projectorSource: sanitizeSourceLabel(projector?.source ?? null),
    schema: start?.schema ?? (session.schemaVersion === 2 ? 'cf7.perf-profile.v2' : 'legacy'),
    schemaVersion: start?.v ?? session.schemaVersion ?? 1,
    runId: coreRunId,
    projectorRunId: alignment.projectorRunId ?? null,
    sessionId: start?.sessionId ?? null,
    pid: start?.pid ?? null,
    coreFileVersion: start?.coreFileVersion ?? null,
    coreMvid: start?.coreMvid ?? null,
    buildIdentity: start?.buildIdentity ?? null,
    buildIdentityReason: start?.buildIdentityReason ?? null,
    payloadClosureHash: hdr?.payloadClosureHash ?? null,
    coreSha256: hdr?.coreSha256 ?? null,
    runtimeMode: hdr?.runtimeMode ?? null,
    backendMode: hdr?.backendMode ?? null,
    compositorRoute: hdr?.compositorRoute ?? compositorRouteFromTiming ?? null,
    gpuRoot: hdr?.gpuRoot ?? null,
    ...readPacingFields(hdr),
    frameSource: frameSourceEvidence(session, projector, devSettings, alignment),
    projectorRoute,
    webViewVersion: hdr?.webViewVersion ?? projector?.webViewVersions?.[0] ?? null,
    gpuPreferenceMode: hdr?.gpuPreferenceMode ?? null,
    flashPlayerLeaf: hdr?.flashPlayerLeaf ?? null,
    flashPlayerIs64Bit: hdr?.flashPlayerIs64Bit ?? null,
    is64BitProcess: start?.is64BitProcess ?? null,
    is64BitOS: start?.is64BitOS ?? null,
    processorCount: start?.processorCount ?? null,
    panelTimingEnabled: hdr?.panelTimingEnabled ?? null,
    hudProfileRequested: hdr?.hudProfileRequested ?? null,
    profileDeepRequested: hdr?.profileDeepRequested ?? null,
    triggerEnabled: hdr?.triggerEnabled ?? null,
    directVisualCombatFxSuppressed: hdr?.directVisualCombatFxSuppressed ?? null,
    devSettings,
    timeline: {
      utcOrigin: start?.utcOrigin ?? null,
      utcStart: session.utcMin !== null ? new Date(session.utcMin).toISOString() : null,
      utcEnd: session.utcMax !== null ? new Date(session.utcMax).toISOString() : null,
      tMsMin: session.tMsMin,
      tMsMax: session.tMsMax,
      durationSec,
      qpcOrigin:
        start?.qpcOrigin !== null && start?.qpcOrigin !== undefined ? start.qpcOrigin.toString() : null,
      qpcFreq:
        start?.qpcFreq !== null && start?.qpcFreq !== undefined ? start.qpcFreq.toString() : null,
      alignment
    },
    integrity: {
      lineCount: session.lineCount,
      parsedCount: session.parsedCount,
      malformedLines: session.malformedLines,
      writeSeqGaps: session.writeSeqGaps,
      invalidWriteSeq: session.invalidWriteSeq,
      invalidEnvelopes: session.invalidEnvelopes,
      boundaryErrors: session.boundaryErrors,
      hasLossCounters: end?.hasLossCounters === true,
      hasSessionStart: start !== null,
      hasSessionHeader: hdr !== null,
      hasSessionEnd: end !== null,
      coreRunIdConflict,
      sessionEndReason: end?.reason ?? null,
      bytesWritten: end?.bytesWritten ?? null,
      truncated: Boolean(end?.truncated || session.sessionTruncated.length > 0),
      sessionTruncatedEvents: session.sessionTruncated.length,
      droppedAfterCap: end?.droppedAfterCap ?? 0,
      packagerTailGapCount: session.packagerTailGaps.length,
      packagerTailGapBytes: tailGapBytes,
      quotaOvershootBytes: start?.quotaOvershootBytes ?? 0,
      drops,
      totalDrops: drops
        ? drops.normalOverflow + drops.priorityOverflow + drops.closingDropped + drops.serializeFailed
        : 0,
      projector: projectorIntegrity
    }
  };
}

function summarizeStartupAndTeardown(session, projector) {
  const startupSpans = session.spans
    .filter(s => s.name.startsWith('startup.') || (s.tMs !== null && s.tMs <= 30000))
    .map(s => ({
      tMs: s.tMs,
      name: s.name,
      durationMs: s.durationMs,
      tier: s.tier,
      detail: s.detail
    }));

  const byNameMap = new Map();
  for (const s of session.spans) {
    const key = s.name || '(unnamed)';
    if (!byNameMap.has(key)) byNameMap.set(key, []);
    if (isFiniteNumber(s.durationMs)) byNameMap.get(key).push(s.durationMs);
  }
  const spansByName = {};
  for (const [name, vals] of byNameMap.entries()) {
    const dist = summarizeDistribution(vals, 3);
    const sumMs = round(vals.reduce((a, b) => a + b, 0), 3);
    spansByName[name] = { count: vals.length, sumMs, p50Ms: dist.p50, p95Ms: dist.p95, maxMs: dist.max };
  }

  const topSpans = [...session.spans]
    .filter(s => isFiniteNumber(s.durationMs))
    .sort((a, b) => b.durationMs - a.durationMs)
    .slice(0, 10)
    .map(s => ({ tMs: s.tMs, name: s.name, durationMs: s.durationMs, tier: s.tier, detail: s.detail }));

  const teardownByComponent = Object.create(null);
  let webViewBeginCount = 0;
  let webViewDisposeCount = 0;
  let webViewDisposeMaxMs = null;
  let webViewDisposeUnclean = 0;
  let stopCaptureCount = 0;
  let stopCaptureMaxMs = null;
  let stopCaptureUnclean = 0;

  for (const ts of session.teardownSpans) {
    const comp = ts.component || 'unknown';
    if (!teardownByComponent[comp]) {
      teardownByComponent[comp] = {
        events: 0,
        phases: Object.create(null),
        uncleanCount: 0,
        errors: []
      };
    }
    const bucket = teardownByComponent[comp];
    bucket.events++;
    if (ts.clean === false) bucket.uncleanCount++;
    if (ts.errorType) bucket.errors.push(ts.errorType);

    const ph = ts.phase || 'unknown';
    if (!bucket.phases[ph]) {
      bucket.phases[ph] = {
        count: 0,
        durationsMs: [],
        cleanCount: 0,
        uncleanCount: 0,
        details: []
      };
    }
    const pb = bucket.phases[ph];
    pb.count++;
    if (isFiniteNumber(ts.durationMs)) pb.durationsMs.push(ts.durationMs);
    if (ts.clean === true) pb.cleanCount++;
    if (ts.clean === false) pb.uncleanCount++;
    if (ts.detail) pb.details.push(ts.detail);

    if (comp === 'web_overlay' && ph === 'begin' && ts.detail === 'webview_dispose') {
      webViewBeginCount++;
    }
    if (comp === 'web_overlay' && ph === 'webview_dispose') {
      webViewDisposeCount++;
      if (isFiniteNumber(ts.durationMs)) {
        webViewDisposeMaxMs =
          webViewDisposeMaxMs === null ? ts.durationMs : Math.max(webViewDisposeMaxMs, ts.durationMs);
      }
      if (ts.clean === false) webViewDisposeUnclean++;
    }
    if (comp === 'world_compositor' && ph === 'stop_capture') {
      stopCaptureCount++;
      if (isFiniteNumber(ts.durationMs)) {
        stopCaptureMaxMs =
          stopCaptureMaxMs === null ? ts.durationMs : Math.max(stopCaptureMaxMs, ts.durationMs);
      }
      if (ts.clean === false) stopCaptureUnclean++;
    }
  }

  for (const comp of Object.keys(teardownByComponent)) {
    const phases = teardownByComponent[comp].phases;
    for (const ph of Object.keys(phases)) {
      const pb = phases[ph];
      const dist = summarizeDistribution(pb.durationsMs, 3);
      phases[ph] = {
        count: pb.count,
        maxMs: dist.max,
        p95Ms: dist.p95,
        lastMs: pb.durationsMs.length > 0 ? round(pb.durationsMs[pb.durationsMs.length - 1], 3) : null,
        cleanCount: pb.cleanCount,
        uncleanCount: pb.uncleanCount,
        lastDetail: pb.details.length > 0 ? pb.details[pb.details.length - 1] : null
      };
    }
  }

  const ackEvent = projector?.shutdownEvents?.find(e => e.phase === 'ack') ?? null;
  const timeoutEvent = projector?.shutdownEvents?.find(e => e.phase === 'timeout_unknown') ?? null;
  const closingEvent = projector?.shutdownEvents?.find(e => e.phase === 'closing') ?? null;

  return {
    startupSpans,
    totalSpans: session.spans.length,
    totalMarks: session.marks.length,
    keyMarks: session.marks.slice(0, 20).map(m => ({ tMs: m.tMs, name: m.name, detail: m.detail })),
    spansByName,
    topSpans,
    teardown: {
      totalEvents: session.teardownSpans.length,
      byComponent: teardownByComponent,
      highlights: {
        helpSurface: teardownByComponent.help_surface ?? null,
        intelSurface: teardownByComponent.intel_surface ?? null,
        webViewDispose: {
          beginCount: webViewBeginCount,
          completedCount: webViewDisposeCount,
          orphanBegin: webViewBeginCount > webViewDisposeCount,
          maxMs: webViewDisposeMaxMs !== null ? round(webViewDisposeMaxMs, 3) : null,
          uncleanCount: webViewDisposeUnclean
        },
        stopCapture: {
          count: stopCaptureCount,
          maxMs: stopCaptureMaxMs !== null ? round(stopCaptureMaxMs, 3) : null,
          uncleanCount: stopCaptureUnclean
        }
      },
      events: session.teardownSpans,
      projectorShutdown: projector
        ? {
            ackPresent: ackEvent !== null,
            clean: ackEvent?.clean ?? null,
            elapsedMs: ackEvent?.elapsedMs ?? null,
            exitCode: ackEvent?.exitCode ?? closingEvent?.exitCode ?? null,
            visualHudFault: ackEvent?.visualHudFault ?? null,
            storageErrors: ackEvent?.storageErrors ?? closingEvent?.storageErrors ?? null,
            timeoutUnknown: timeoutEvent !== null,
            eventCount: projector.shutdownEvents.length
          }
        : null
    }
  };
}

function summarizeFrameAndCompositorPacing(session, projector) {
  const gateBreakdown = Object.create(null);
  const readySamples = [];

  for (const rs of session.renderSamples) {
    const g = rs.gate ?? 'unknown';
    gateBreakdown[g] = (gateBreakdown[g] ?? 0) + 1;
    if (g === 'ready') readySamples.push(rs);
  }

  const sliceSize = readySamples.length > 0 ? Math.max(1, Math.floor(readySamples.length * 0.2)) : 0;
  const headSamples = sliceSize > 0 ? readySamples.slice(0, sliceSize) : [];
  const tailSamples = sliceSize > 0 ? readySamples.slice(readySamples.length - sliceSize) : [];

  // Scene ids are local to this run. Keep the actual time spent at each
  // AS2 tier, even when both arms visited exactly the same set of tiers.
  const scenes = new Map();
  for (const rs of readySamples) {
    if (!scenes.has(rs.scene)) scenes.set(rs.scene, []);
    scenes.get(rs.scene).push(rs);
  }
  const byScene = Array.from(scenes, ([scene, samples]) => {
    const tierDurationMs = Object.create(null);
    for (const s of samples) {
      if (s.durationMs > 0) {
        const tier = s.renderTier ?? 'unknown';
        tierDurationMs[tier] = (tierDurationMs[tier] ?? 0) + s.durationMs;
      }
    }
    return { scene, ...summarizeRenderWindow(samples), tierDurationMs };
  });
  // A renderTier alone cannot tell us the actual resolution. Use presented
  // receipts, never pending requests. Avoid assigning the transition interval
  // before the first receipt to any resolution.
  const presented = session.renderSchedulePresented
    .filter(s => s.tMs !== null && s.sourceWidth > 0 && s.sourceHeight > 0)
    .sort((a, b) => a.tMs - b.tMs);
  const resolutionTimeline = [];
  for (const s of presented) {
    const size = `${s.sourceWidth}x${s.sourceHeight}`;
    const prev = resolutionTimeline.at(-1);
    if (prev?.size === size) continue;
    if (prev) prev.untilNextChangeMs = round(s.tMs - prev.tMs, 3);
    resolutionTimeline.push({ tMs: s.tMs, size, untilNextChangeMs: null });
  }
  const overall = summarizeRenderWindow(readySamples);
  const head = summarizeRenderWindow(headSamples);
  const tail = summarizeRenderWindow(tailSamples);

  // B01: Strictly validate AS2 v3 6-bucket breakdowns across ready samples.
  // Incomplete objects (<6 buckets) are reported separately and excluded from v3 bucket distributions.
  const dominantBucketCounts = Object.create(null);
  const bucketSeries = Object.create(null);
  for (const [shortName] of AS2_BREAKDOWN_BUCKETS) bucketSeries[shortName] = [];
  let v3CompleteCount = 0;
  let v3ValidCount = 0;
  let v3IncompleteCount = 0;
  let v3SumMismatches = 0;

  for (const rs of readySamples) {
    const bd = rs.as2Breakdown;
    if (!bd) continue;
    if (!bd.complete) {
      v3IncompleteCount++;
      continue;
    }
    v3CompleteCount++;
    if (bd.sumMatchesMaxFrame === false) {
      v3SumMismatches++;
    }
    // B01: Exclude sum-mismatched or unverified breakdowns from v3 bucket distributions.
    if (bd.valid !== true) continue;
    v3ValidCount++;
    if (bd.dominantBucket) {
      dominantBucketCounts[bd.dominantBucket] = (dominantBucketCounts[bd.dominantBucket] ?? 0) + 1;
    }
    for (const [shortName, canonicalKey] of AS2_BREAKDOWN_BUCKETS) {
      if (isFiniteNumber(bd[canonicalKey])) bucketSeries[shortName].push(bd[canonicalKey]);
    }
  }

  const bucketP95Ms = {};
  for (const [shortName] of AS2_BREAKDOWN_BUCKETS) {
    bucketP95Ms[shortName] = summarizeDistribution(bucketSeries[shortName], 2).p95;
  }

  const worstPool = readySamples.length > 0 ? readySamples : session.renderSamples;
  const worstScope = readySamples.length > 0 ? 'gate=ready' : 'all_fallback';
  const topWorstFrames = [...worstPool]
    .filter(rs => isFiniteNumber(rs.maxFrameMs))
    .sort((a, b) => {
      if (b.maxFrameMs !== a.maxFrameMs) return b.maxFrameMs - a.maxFrameMs;
      return (a.tMs ?? 0) - (b.tMs ?? 0);
    })
    .slice(0, 10)
    .map(rs => ({
      tMs: rs.tMs,
      utc: rs.utc,
      scene: rs.scene,
      seq: rs.seq,
      fps: rs.fps,
      maxFrameMs: rs.maxFrameMs,
      longFrames: rs.longFrames,
      quality: rs.quality,
      renderTier: rs.renderTier,
      gate: rs.gate,
      admitted: rs.admitted,
      as2Breakdown: rs.as2Breakdown
    }));

  // Compositor pacing summary (M03 + M04).
  const cAll = session.compositorTimings;
  const cReady = cAll.filter(c => c.ready === true);
  const compositorPopulation = cReady.length > 0 ? 'ready' : cAll.length > 0 ? 'all_fallback' : 'empty';
  const cPool = cReady.length > 0 ? cReady : cAll;

  // M03: Exclude zero-filled absent-timing samples when aggregating timing percentiles.
  const cWithIntervalTiming = cPool.filter(c => (c.intervalCount ?? 0) > 0);
  const cWithAnyTiming = cPool.filter(c => (c.count ?? 0) > 0);
  const cWithFreshTiming = cPool.filter(c => (c.freshCount ?? 0) > 0);

  const routes = [...new Set(cAll.map(c => c.compositorRoute).filter(Boolean))];
  const sourceResolutions = [
    ...new Set(cAll.filter(c => c.width > 0 && c.height > 0).map(c => `${c.width}x${c.height}`))
  ];
  const outputResolutions = [
    ...new Set(
      cAll
        .filter(c => c.outputWidth > 0 && c.outputHeight > 0)
        .map(c => `${c.outputWidth}x${c.outputHeight}`)
    )
  ];

  const maxOf = (arr, fn) => {
    let m = null;
    for (const item of arr) {
      const v = fn(item);
      if (isFiniteNumber(v) && (m === null || v > m)) m = v;
    }
    return m;
  };

  const gapSamples = cPool.filter(c => c.worldGapAvailable === true);
  const unavailableGapSamples = cPool.length - gapSamples.length;
  const anyGapAvailable = gapSamples.length > 0;

  const worldGap = {
    worldGapAvailable: anyGapAvailable,
    allSamplesAvailable: cPool.length > 0 && unavailableGapSamples === 0,
    availableSamples: gapSamples.length,
    unavailableSamples: unavailableGapSamples,
    longestNoNewWorldMs: anyGapAvailable
      ? summarizeDistribution(gapSamples.map(c => c.longestNoNewWorldMs), 2)
      : null,
    sessionLongestNoNewWorldMs: anyGapAvailable
      ? round(maxOf(gapSamples, c => c.sessionLongestNoNewWorldMs), 2)
      : null,
    currentNoNewWorldMsMax: anyGapAvailable
      ? round(maxOf(gapSamples, c => c.currentNoNewWorldMs), 2)
      : null,
    freshWorldFramesMax: anyGapAvailable ? maxOf(gapSamples, c => c.freshWorldFrames) : null,
    repeatPresentsMax: anyGapAvailable ? maxOf(gapSamples, c => c.repeatPresents) : null,
    noNewWorldOver67: anyGapAvailable ? maxOf(gapSamples, c => c.noNewWorldOver67) : null,
    noNewWorldOver100: anyGapAvailable ? maxOf(gapSamples, c => c.noNewWorldOver100) : null,
    noNewWorldOver250: anyGapAvailable ? maxOf(gapSamples, c => c.noNewWorldOver250) : null,
    excess67MsTotal: anyGapAvailable ? round(maxOf(gapSamples, c => c.excess67MsTotal), 2) : null
  };

  const hudDiagSamples = cAll.filter(c => c.hudCostEffective && c.presentationDiag);
  const lastHudDiag =
    hudDiagSamples.length > 0 ? hudDiagSamples[hudDiagSamples.length - 1].presentationDiag : null;

  // Projector phase-profile stage aggregation (if present).
  let projectorPhaseProfile = null;
  if (projector && (projector.phaseProfiles.length > 0 || projector.probes.length > 0)) {
    const stageNames = ['gap', 'idle', 'advance', 'draw', 'flush', 'requestFrame', 'busy'];
    const stageBuckets = Object.fromEntries(stageNames.map(s => [s, []]));
    let totalRows = 0;
    let busyOver67 = 0;
    let busyOver100 = 0;

    for (const report of projector.phaseProfiles) {
      const fields = report.fields ?? ['at', 'source', 'steps', ...stageNames];
      const idxMap = Object.fromEntries(stageNames.map(s => [s, fields.indexOf(s)]));
      for (const row of report.rows) {
        if (!Array.isArray(row)) continue;
        totalRows++;
        for (const s of stageNames) {
          const idx = idxMap[s];
          if (idx >= 0 && isFiniteNumber(row[idx])) {
            stageBuckets[s].push(row[idx]);
          }
        }
        const bIdx = idxMap.busy;
        if (bIdx >= 0 && isFiniteNumber(row[bIdx])) {
          if (row[bIdx] >= 67) busyOver67++;
          if (row[bIdx] >= 100) busyOver100++;
        }
      }
    }

    const buffers = new Set();
    const qualityAndSamples = new Set();
    let loadedProbes = 0;
    let interpolationViolations = 0;
    for (const p of projector.probes) {
      if (!p.loaded) continue;
      loadedProbes++;
      if (p.bufferWidth > 0 && p.bufferHeight > 0) {
        buffers.add(`${p.bufferWidth}x${p.bufferHeight}`);
      }
      if (p.quality && p.requestedSamples !== null) {
        qualityAndSamples.add(`${p.quality}/${p.requestedSamples}`);
      }
      if (p.interpolationEnabled !== false) interpolationViolations++;
    }

    projectorPhaseProfile = {
      reports: projector.phaseProfiles.length,
      totalRows,
      droppedRows: projector.phaseProfileDroppedRows,
      seqGaps: projector.phaseProfileSeqGaps,
      seqOutOfOrder: projector.phaseProfileSeqOutOfOrder,
      busyOver67: totalRows > 0 ? busyOver67 : null,
      busyOver100: totalRows > 0 ? busyOver100 : null,
      stages: Object.fromEntries(stageNames.map(s => [s, summarizeDistribution(stageBuckets[s], 2)])),
      loadedProbes,
      buffers: [...buffers].sort(),
      qualityAndSamples: [...qualityAndSamples].sort(),
      interpolationViolations
    };
  }

  return {
    render: {
      totalSamples: session.renderSamples.length,
      readySamples: readySamples.length,
      byScene,
      resolutionTimeline,
      invalidReadySamples: readySamples.filter(s => !Number.isSafeInteger(s.frames) || s.frames <= 0 ||
        !(s.durationMs > 0) || s.maxFrameMs === null || s.maxFrameMs < 0).length,
      gateBreakdown,
      overall,
      head,
      tail,
      as2V3: {
        samplesWithBreakdown: v3CompleteCount,
        validBreakdowns: v3ValidCount,
        incompleteBreakdowns: v3IncompleteCount,
        totalReadySamples: readySamples.length,
        sumMismatches: v3SumMismatches,
        dominantBucketCounts,
        bucketP95Ms
      },
      worstScope,
      topWorstFrames
    },
    perfSamples:
      session.perfSamples.length > 0
        ? {
            count: session.perfSamples.length,
            sourceFrameAvailableSamples: session.perfSamples.filter(
              s => s.sourceFrameAvailable === true
            ).length,
            as2SampleFrame: summarizeDistribution(
              session.perfSamples.map(s => s.as2SampleFrame),
              0
            ),
            sourceFps: summarizeDistribution(
              session.perfSamples.map(s => s.sourceFps),
              2
            ),
            acceptedFps: summarizeDistribution(
              session.perfSamples.map(s => s.acceptedFps),
              2
            ),
            rejectReasons: session.perfSamples.reduce((acc, s) => {
              if (s.sampleRejectReason) {
                acc[s.sampleRejectReason] = (acc[s.sampleRejectReason] ?? 0) + 1;
              }
              return acc;
            }, Object.create(null))
          }
        : null,
    compositor: {
      samples: cAll.length,
      readySamples: cReady.length,
      population: compositorPopulation,
      advancingSamples: cAll.filter(c => c.advancing === true).length,
      routes,
      sourceResolutions,
      outputResolutions,
      receivedMax: maxOf(cAll, c => c.received),
      presentedMax: maxOf(cAll, c => c.presented),
      supersededMax: maxOf(cAll, c => c.superseded),
      cpuReadbacksMax: maxOf(cAll, c => c.cpuReadbacks),
      rasterUploadsMax: maxOf(cAll, c => c.rasterUploads),
      rasterUploadedBytesMax: maxOf(cAll, c => c.rasterUploadedBytes),
      physicalScanoutVerified: cAll.some(c => c.physicalScanoutVerified === true),
      intervalP50Ms: summarizeDistribution(cWithIntervalTiming.map(c => c.intervalP50Ms), 2),
      intervalP95Ms: summarizeDistribution(cWithIntervalTiming.map(c => c.intervalP95Ms), 2),
      intervalP99Ms: summarizeDistribution(cWithIntervalTiming.map(c => c.intervalP99Ms), 2),
      intervalMaxMs: summarizeDistribution(cWithIntervalTiming.map(c => c.intervalMaxMs), 2),
      submitP95Ms: summarizeDistribution(cWithAnyTiming.map(c => c.submitP95Ms), 2),
      presentP95Ms: summarizeDistribution(cWithAnyTiming.map(c => c.presentP95Ms), 2),
      freshAgeP95Ms: summarizeDistribution(cWithFreshTiming.map(c => c.freshAgeP95Ms), 2),
      worldGap,
      hudCostEffectiveSamples: hudDiagSamples.length,
      lastPresentationDiag: lastHudDiag
    },
    projectorPhaseProfile
  };
}

/**
 * M02: Merge probe.bitmaps and phase-profile.bitmaps while deduplicating paired single-drain
 * snapshots (player.mjs passes the same snapshot to probe and immediately to phase-profile).
 * Preserves standalone phase-profile snapshots (e.g. final shutdown drain or after a dropped probe).
 */
function mergeDeduplicatedBitmapEvents(projector) {
  const probeEvents = projector.probes
    .filter(p => p.bitmaps !== null)
    .map(p => ({ tMs: p.tMs, utcMs: p.utcMs, utc: p.utc, bmp: p.bitmaps, source: 'probe' }));
  const phaseEvents = projector.phaseProfiles
    .filter(r => r.bitmaps !== null)
    .map(r => ({ tMs: r.tMs, utcMs: r.utcMs, utc: r.utc, bmp: r.bitmaps, source: 'phase-profile' }));

  const merged = [...probeEvents];
  for (const pe of phaseEvents) {
    const isPairedDuplicate = probeEvents.some(pr => {
      const closeInTime =
        pe.utcMs !== null && pr.utcMs !== null
          ? Math.abs(pe.utcMs - pr.utcMs) <= 250
          : pe.tMs !== null && pr.tMs !== null
            ? Math.abs(pe.tMs - pr.tMs) <= 250
            : false;
      if (!closeInTime) return false;
      return (
        pe.bmp.decodedBitmapBytes === pr.bmp.decodedBitmapBytes &&
        (pe.bmp.total?.decodes ?? null) === (pr.bmp.total?.decodes ?? null) &&
        (pe.bmp.window?.decodes ?? null) === (pr.bmp.window?.decodes ?? null) &&
        (pe.bmp.window?.totalMs ?? null) === (pr.bmp.window?.totalMs ?? null)
      );
    });
    if (!isPairedDuplicate) {
      merged.push(pe);
    }
  }

  merged.sort((a, b) => {
    if (a.utcMs !== null && b.utcMs !== null && a.utcMs !== b.utcMs) return a.utcMs - b.utcMs;
    if (a.tMs !== null && b.tMs !== null && a.tMs !== b.tMs) return a.tMs - b.tMs;
    return 0;
  });
  return merged;
}

// Legacy rows have no creation time. Only reject a linked Windows boot/service
// subtree below an application process in the *same* snapshot. Neither a large
// fan-out nor a lone executable name demonstrates a stale PPID.
function hasSystemTreeConflict(processes) {
  const byPid = new Map();
  for (const p of processes) {
    if (Number.isSafeInteger(p.pid) && p.pid > 0) byPid.set(p.pid, p);
  }
  const leaf = p => p.image.split(/[\\/]/).pop().toLowerCase();
  for (const child of byPid.values()) {
    const image = leaf(child);
    if (!['services.exe', 'lsass.exe', 'svchost.exe'].includes(image)) continue;
    const boot = byPid.get(child.ppid);
    const host = byPid.get(boot?.ppid);
    if (!host || !['core', 'player', 'webview2'].includes(host.role) ||
        host === child || host === boot || child === boot) continue;
    if (leaf(boot) === (image === 'svchost.exe' ? 'services.exe' : 'wininit.exe')) return true;
  }
  return false;
}

function summarizeTreeIntegrity(samples) {
  const result = {
    systemTreeConflictSamples: 0,
    samplesWithCoverage: 0,
    invalidCoverageSamples: 0,
    incompleteSnapshotSamples: 0,
    ...Object.fromEntries(PRUNED_BRANCH_KEYS.map(key => [key, 0]))
  };
  for (const s of samples) {
    if (hasSystemTreeConflict(s.processes)) result.systemTreeConflictSamples++;
    const coverage = s.treeCoverage;
    if (!coverage) continue;
    if (coverage.invalid) {
      result.invalidCoverageSamples++;
      continue;
    }
    result.samplesWithCoverage++;
    if (!coverage.snapshotComplete) result.incompleteSnapshotSamples++;
    for (const key of PRUNED_BRANCH_KEYS) result[key] += coverage[key];
  }
  return result;
}

function summarizeMemoryAndResources(session, projector) {
  const prSamples = session.processResources;
  const integrity = summarizeTreeIntegrity(prSamples);
  // A surviving subset cannot stand in for the whole-session peaks or slopes.
  const reportTree = !(integrity.systemTreeConflictSamples || integrity.incompleteSnapshotSamples ||
    integrity.invalidCoverageSamples);
  const roles = ['core', 'player', 'webview2', 'child'];
  const roleSeries = Object.fromEntries(
    roles.map(r => [
      r,
      {
        images: new Set(),
        is64BitValues: new Set(),
        maxProcessCount: 0,
        privatePts: [],
        wsPts: [],
        handles: [],
        gdiHandles: [],
        userHandles: [],
        cpuVals: [],
        pageFaultsDeltaTotal: 0
      }
    ])
  );

  const totalPrivatePts = [];
  const totalWsPts = [];
  const totalHandles = [];
  const totalGdi = [];
  const totalUser = [];
  let totalProcessCountPeak = 0;
  let totalPageFaultsDelta = 0;

  const availPhysPts = [];
  const commitTotalPts = [];
  let commitLimitMin = null;
  let commitLimitMax = null;
  let totalPhysBytes = null;
  let minCommitHeadroomBytes = null;

  const gcHeapPts = [];
  const gcGen0Vals = [];
  const gcGen1Vals = [];
  const gcGen2Vals = [];
  const gcPauseVals = [];
  let tpThreadsPeak = null;
  let tpPendingPeak = null;

  // W3-1: Additive WebView2 ownership lineage tracking & exact conservation validation.
  const wv2Owners = ['core', 'player', 'unknown'];
  const wv2OwnerSeries = Object.fromEntries(
    wv2Owners.map(o => [o, { maxProcessCount: 0, privatePts: [], wsPts: [] }])
  );
  const wv2SimPrivatePts = [];
  const wv2SimWsPts = [];
  const lineageStatusCounts = Object.create(null);
  let wv2LineageSamples = 0;
  let wv2IncompletePrivateSamples = 0;
  let wv2IncompleteWsSamples = 0;
  let wv2CountViolations = 0;
  let wv2PrivateByteViolations = 0;
  let wv2WsByteViolations = 0;

  for (const s of prSamples) {
    // M07: Preserve null tMs instead of coercing to 0.
    const tMs = s.tMs;

    const perRoleTick = Object.create(null);
    const wv2TickByOwner = {
      core: { count: 0, privSum: 0, hasPriv: false, wsSum: 0, hasWs: false },
      player: { count: 0, privSum: 0, hasPriv: false, wsSum: 0, hasWs: false },
      unknown: { count: 0, privSum: 0, hasPriv: false, wsSum: 0, hasWs: false }
    };
    let wv2RowCount = 0;
    let wv2RowHasOwnerField = false;
    let wv2RowPrivKnownSum = 0;
    let wv2RowHasPriv = false;
    let wv2RowWsKnownSum = 0;
    let wv2RowHasWs = false;

    for (const p of s.processes) {
      if (!reportTree && p.role !== 'core' && p.role !== 'player') continue;
      const r = roles.includes(p.role) ? p.role : 'child';
      if (!perRoleTick[r]) {
        perRoleTick[r] = {
          count: 0,
          privateSum: 0,
          hasPrivate: false,
          wsSum: 0,
          hasWs: false,
          handles: 0,
          hasHandles: false,
          gdi: 0,
          hasGdi: false,
          user: 0,
          hasUser: false,
          cpu: 0,
          hasCpu: false
        };
      }
      const rt = perRoleTick[r];
      const rs = roleSeries[r];
      rt.count++;
      if (p.image) rs.images.add(p.image);
      if (typeof p.is64Bit === 'boolean') rs.is64BitValues.add(p.is64Bit);
      if (isFiniteNumber(p.privateBytes)) {
        rt.privateSum += p.privateBytes;
        rt.hasPrivate = true;
      }
      if (isFiniteNumber(p.wsBytes)) {
        rt.wsSum += p.wsBytes;
        rt.hasWs = true;
      }
      if (isFiniteNumber(p.handleCount)) {
        rt.handles += p.handleCount;
        rt.hasHandles = true;
      }
      if (isFiniteNumber(p.gdiHandles)) {
        rt.gdi += p.gdiHandles;
        rt.hasGdi = true;
      }
      if (isFiniteNumber(p.userHandles)) {
        rt.user += p.userHandles;
        rt.hasUser = true;
      }
      if (isFiniteNumber(p.cpuPct)) {
        rt.cpu += p.cpuPct;
        rt.hasCpu = true;
      }
      if (isFiniteNumber(p.pageFaultsDelta) && p.pageFaultsDelta > 0) {
        rs.pageFaultsDeltaTotal += p.pageFaultsDelta;
      }

      if (r === 'webview2') {
        wv2RowCount++;
        if (isFiniteNumber(p.privateBytes)) {
          wv2RowPrivKnownSum += p.privateBytes;
          wv2RowHasPriv = true;
        }
        if (isFiniteNumber(p.wsBytes)) {
          wv2RowWsKnownSum += p.wsBytes;
          wv2RowHasWs = true;
        }
        if (p.webview2Owner !== null) {
          wv2RowHasOwnerField = true;
          const bucket = wv2Owners.includes(p.webview2Owner) ? p.webview2Owner : 'unknown';
          const ob = wv2TickByOwner[bucket];
          ob.count++;
          if (isFiniteNumber(p.privateBytes)) {
            ob.privSum += p.privateBytes;
            ob.hasPriv = true;
          }
          if (isFiniteNumber(p.wsBytes)) {
            ob.wsSum += p.wsBytes;
            ob.hasWs = true;
          }
        }
        if (p.lineageStatus !== null) {
          lineageStatusCounts[p.lineageStatus] = (lineageStatusCounts[p.lineageStatus] ?? 0) + 1;
        }
      }
    }

    // W3-1: Detect lineage presence on this tick (either totals rollups or per-row webview2Owner).
    const hasTotalsLineage =
      s.totals.webview2Count !== null ||
      s.totals.webview2CoreCount !== null ||
      s.totals.webview2PlayerCount !== null ||
      s.totals.webview2UnknownCount !== null ||
      s.totals.webview2CorePrivateBytes !== null ||
      s.totals.webview2PlayerPrivateBytes !== null ||
      s.totals.webview2UnknownPrivateBytes !== null;

    if (reportTree && (wv2RowHasOwnerField || hasTotalsLineage)) {
      wv2LineageSamples++;
      if ((s.totals.webview2IncompletePrivateCount ?? 0) > 0) wv2IncompletePrivateSamples++;
      if ((s.totals.webview2IncompleteWsCount ?? 0) > 0) wv2IncompleteWsSamples++;

      // Resolve authoritative per-owner counts & bytes for this tick (preferring exact totals.* when present).
      const tickCounts = {
        core: s.totals.webview2CoreCount ?? wv2TickByOwner.core.count,
        player: s.totals.webview2PlayerCount ?? wv2TickByOwner.player.count,
        unknown: s.totals.webview2UnknownCount ?? wv2TickByOwner.unknown.count
      };
      const tickPrivBytes = {
        core:
          s.totals.webview2CorePrivateBytes !== null
            ? s.totals.webview2CorePrivateBytes
            : wv2TickByOwner.core.count === 0
              ? 0
              : wv2TickByOwner.core.hasPriv
                ? wv2TickByOwner.core.privSum
                : null,
        player:
          s.totals.webview2PlayerPrivateBytes !== null
            ? s.totals.webview2PlayerPrivateBytes
            : wv2TickByOwner.player.count === 0
              ? 0
              : wv2TickByOwner.player.hasPriv
                ? wv2TickByOwner.player.privSum
                : null,
        unknown:
          s.totals.webview2UnknownPrivateBytes !== null
            ? s.totals.webview2UnknownPrivateBytes
            : wv2TickByOwner.unknown.count === 0
              ? 0
              : wv2TickByOwner.unknown.hasPriv
                ? wv2TickByOwner.unknown.privSum
                : null
      };
      const tickWsBytes = {
        core:
          s.totals.webview2CoreWsBytes !== null
            ? s.totals.webview2CoreWsBytes
            : wv2TickByOwner.core.count === 0
              ? 0
              : wv2TickByOwner.core.hasWs
                ? wv2TickByOwner.core.wsSum
                : null,
        player:
          s.totals.webview2PlayerWsBytes !== null
            ? s.totals.webview2PlayerWsBytes
            : wv2TickByOwner.player.count === 0
              ? 0
              : wv2TickByOwner.player.hasWs
                ? wv2TickByOwner.player.wsSum
                : null,
        unknown:
          s.totals.webview2UnknownWsBytes !== null
            ? s.totals.webview2UnknownWsBytes
            : wv2TickByOwner.unknown.count === 0
              ? 0
              : wv2TickByOwner.unknown.hasWs
                ? wv2TickByOwner.unknown.wsSum
                : null
      };

      for (const owner of wv2Owners) {
        const os = wv2OwnerSeries[owner];
        if (tickCounts[owner] > os.maxProcessCount) os.maxProcessCount = tickCounts[owner];
        if (tickPrivBytes[owner] !== null) os.privatePts.push({ tMs, value: tickPrivBytes[owner] });
        if (tickWsBytes[owner] !== null) os.wsPts.push({ tMs, value: tickWsBytes[owner] });
      }

      // Simultaneous aggregate WebView2 bytes at this exact tick (never sum-of-peaks!).
      const simWv2Priv =
        s.totals.webview2PrivateBytes !== null
          ? s.totals.webview2PrivateBytes
          : wv2RowCount === 0
            ? 0
            : wv2RowHasPriv
              ? wv2RowPrivKnownSum
              : null;
      const simWv2Ws =
        s.totals.webview2WsBytes !== null
          ? s.totals.webview2WsBytes
          : wv2RowCount === 0
            ? 0
            : wv2RowHasWs
              ? wv2RowWsKnownSum
              : null;
      if (simWv2Priv !== null) wv2SimPrivatePts.push({ tMs, value: simWv2Priv });
      if (simWv2Ws !== null) wv2SimWsPts.push({ tMs, value: simWv2Ws });

      // W3-1 Exact conservation checks: legacy webview2 totals === core + player + unknown!
      const ownerCountSum = tickCounts.core + tickCounts.player + tickCounts.unknown;
      const expectedWv2Count = s.totals.webview2Count ?? wv2RowCount;
      if (ownerCountSum !== expectedWv2Count || (s.totals.webview2Count !== null && s.totals.webview2Count !== wv2RowCount)) {
        wv2CountViolations++;
      }

      const ownerPrivSum = (tickPrivBytes.core ?? 0) + (tickPrivBytes.player ?? 0) + (tickPrivBytes.unknown ?? 0);
      const expectedPrivTotal = simWv2Priv ?? 0;
      const rowPrivMismatch = wv2RowHasPriv && simWv2Priv !== null && simWv2Priv !== wv2RowPrivKnownSum;
      if (ownerPrivSum !== expectedPrivTotal || rowPrivMismatch) {
        wv2PrivateByteViolations++;
      }

      const ownerWsSum = (tickWsBytes.core ?? 0) + (tickWsBytes.player ?? 0) + (tickWsBytes.unknown ?? 0);
      const expectedWsTotal = simWv2Ws ?? 0;
      const rowWsMismatch = wv2RowHasWs && simWv2Ws !== null && simWv2Ws !== wv2RowWsKnownSum;
      if (ownerWsSum !== expectedWsTotal || rowWsMismatch) {
        wv2WsByteViolations++;
      }
    }

    for (const r of roles) {
      const rt = perRoleTick[r];
      if (!rt) continue;
      const rs = roleSeries[r];
      if (rt.count > rs.maxProcessCount) rs.maxProcessCount = rt.count;
      if (rt.hasPrivate) rs.privatePts.push({ tMs, value: rt.privateSum });
      if (rt.hasWs) rs.wsPts.push({ tMs, value: rt.wsSum });
      if (rt.hasHandles) rs.handles.push(rt.handles);
      if (rt.hasGdi) rs.gdiHandles.push(rt.gdi);
      if (rt.hasUser) rs.userHandles.push(rt.user);
      if (rt.hasCpu) rs.cpuVals.push(rt.cpu);
    }

    if (reportTree) {
      if (isFiniteNumber(s.totals.count) && s.totals.count > totalProcessCountPeak) {
        totalProcessCountPeak = s.totals.count;
      }
      if (isFiniteNumber(s.totals.privateBytes)) {
        totalPrivatePts.push({ tMs, value: s.totals.privateBytes });
      }
      if (isFiniteNumber(s.totals.wsBytes)) {
        totalWsPts.push({ tMs, value: s.totals.wsBytes });
      }
      if (isFiniteNumber(s.totals.handleCount)) totalHandles.push(s.totals.handleCount);
      if (isFiniteNumber(s.totals.gdiHandles)) totalGdi.push(s.totals.gdiHandles);
      if (isFiniteNumber(s.totals.userHandles)) totalUser.push(s.totals.userHandles);
      if (isFiniteNumber(s.totals.pageFaultsDelta) && s.totals.pageFaultsDelta > 0) {
        totalPageFaultsDelta += s.totals.pageFaultsDelta;
      }
    }

    // System memory (M13: loop extrema, no Math.min(...arr) spread)
    if (isFiniteNumber(s.system.totalPhysBytes)) totalPhysBytes = s.system.totalPhysBytes;
    if (isFiniteNumber(s.system.availPhysBytes)) {
      availPhysPts.push({ tMs, value: s.system.availPhysBytes });
    }
    if (isFiniteNumber(s.system.commitTotalBytes)) {
      commitTotalPts.push({ tMs, value: s.system.commitTotalBytes });
    }
    if (isFiniteNumber(s.system.commitLimitBytes)) {
      const lim = s.system.commitLimitBytes;
      if (commitLimitMin === null || lim < commitLimitMin) commitLimitMin = lim;
      if (commitLimitMax === null || lim > commitLimitMax) commitLimitMax = lim;
      if (isFiniteNumber(s.system.commitTotalBytes)) {
        const headroom = lim - s.system.commitTotalBytes;
        if (minCommitHeadroomBytes === null || headroom < minCommitHeadroomBytes) {
          minCommitHeadroomBytes = headroom;
        }
      }
    }

    // CLR metrics
    if (isFiniteNumber(s.clr.gcHeapBytes)) gcHeapPts.push({ tMs, value: s.clr.gcHeapBytes });
    if (isFiniteNumber(s.clr.gcGen0)) gcGen0Vals.push(s.clr.gcGen0);
    if (isFiniteNumber(s.clr.gcGen1)) gcGen1Vals.push(s.clr.gcGen1);
    if (isFiniteNumber(s.clr.gcGen2)) gcGen2Vals.push(s.clr.gcGen2);
    if (isFiniteNumber(s.clr.gcPauseMs)) gcPauseVals.push(s.clr.gcPauseMs);
    if (isFiniteNumber(s.clr.threadPoolThreads)) {
      tpThreadsPeak =
        tpThreadsPeak === null ? s.clr.threadPoolThreads : Math.max(tpThreadsPeak, s.clr.threadPoolThreads);
    }
    if (isFiniteNumber(s.clr.threadPoolPending)) {
      tpPendingPeak =
        tpPendingPeak === null ? s.clr.threadPoolPending : Math.max(tpPendingPeak, s.clr.threadPoolPending);
    }
  }

  const counterDelta = vals => {
    if (vals.length === 0) return { start: null, end: null, delta: null };
    const start = vals[0];
    const end = vals[vals.length - 1];
    return { start, end, delta: round(end - start, 3) };
  };

  const peakAndEnd = vals => {
    if (vals.length === 0) return { peak: null, end: null };
    let peak = vals[0];
    for (const v of vals) if (v > peak) peak = v;
    return { peak, end: vals[vals.length - 1] };
  };

  const byRole = {};
  for (const r of roles) {
    const rs = roleSeries[r];
    if (rs.maxProcessCount === 0 && rs.privatePts.length === 0 && rs.wsPts.length === 0) {
      byRole[r] = null;
      continue;
    }
    const is64Arr = [...rs.is64BitValues];
    const cpuDist = summarizeDistribution(rs.cpuVals, 2);
    byRole[r] = {
      images: [...rs.images].sort(),
      is64Bit: is64Arr.length === 1 ? is64Arr[0] : is64Arr.length > 1 ? 'mixed' : null,
      maxProcessCount: rs.maxProcessCount,
      privateMiB: computeTrajectory(rs.privatePts, { scale: 1 / MIB, digits: 2 }),
      wsMiB: computeTrajectory(rs.wsPts, { scale: 1 / MIB, digits: 2 }),
      handles: peakAndEnd(rs.handles),
      gdiHandles: peakAndEnd(rs.gdiHandles),
      userHandles: peakAndEnd(rs.userHandles),
      pageFaultsDeltaTotal: rs.pageFaultsDeltaTotal,
      cpuPct: { mean: cpuDist.mean, peak: cpuDist.max }
    };
  }

  // AudioV2 passive counters summary.
  const ac = session.audioCounters;
  let audioV2 = null;
  if (ac.length > 0) {
    const first = ac[0];
    const last = ac[ac.length - 1];
    let readyGenChanges = 0;
    let deviceGenChanges = 0;
    let sfxPlayedDeltaSum = 0;
    let bgmPlayingSamples = 0;
    for (let i = 0; i < ac.length; i++) {
      if (ac[i].bgmPlaying === true) bgmPlayingSamples++;
      if (isFiniteNumber(ac[i].sfxPlayedDelta)) sfxPlayedDeltaSum += ac[i].sfxPlayedDelta;
      if (i > 0) {
        if (ac[i].audioReadyGeneration !== ac[i - 1].audioReadyGeneration) readyGenChanges++;
        if (ac[i].deviceGeneration !== ac[i - 1].deviceGeneration) deviceGenChanges++;
      }
    }
    audioV2 = {
      samples: ac.length,
      readyLatest: last.ready,
      everReady: ac.some(a => a.ready === true),
      audioReadyGenerationStart: first.audioReadyGeneration,
      audioReadyGenerationEnd: last.audioReadyGeneration,
      audioReadyGenerationChanges: readyGenChanges,
      deviceGenerationStart: first.deviceGeneration,
      deviceGenerationEnd: last.deviceGeneration,
      deviceGenerationChanges: deviceGenChanges,
      loadedSfx: last.loadedSfx,
      failedSfx: last.failedSfx,
      overrides: last.overrides,
      bgmPlayingSamples,
      sfxPlayed: last.sfxPlayed,
      sfxPlayedDeltaSum,
      sfxThrottled: last.sfxThrottled,
      sfxStartFailure: last.sfxStartFailure,
      sfxRecoveryDrops: last.sfxRecoveryDrops,
      sfxPreReadyDrops: last.sfxPreReadyDrops,
      sfxStaleGenDrops: last.sfxStaleGenDrops,
      sfxUnknownId: last.sfxUnknownId,
      meters: {
        meterSemantics: last.meterSemantics ?? 'passive_snapshot_only',
        bgmClipCount: last.bgmClipCount,
        sfxClipCount: last.sfxClipCount,
        bgmDeviceInterruptCount: last.bgmDeviceInterruptCount,
        sfxDeviceInterruptCount: last.sfxDeviceInterruptCount,
        bgmFrameCount: last.bgmFrameCount,
        sfxFrameCount: last.sfxFrameCount
      }
    };
  }

  // Projector decoded bitmap & first-use decode spikes (H03 + M02 + M07).
  let projectorBitmaps = null;
  if (projector) {
    const bmpEvents = mergeDeduplicatedBitmapEvents(projector);
    const displayBytesPts = projector.probes
      .filter(p => isFiniteNumber(p.displayBitmapBytes))
      .map(p => ({ tMs: p.tMs, value: p.displayBitmapBytes }));
    const displayCountPeak = projector.probes.reduce(
      (m, p) =>
        isFiniteNumber(p.displayBitmapCount) && (m === null || p.displayBitmapCount > m)
          ? p.displayBitmapCount
          : m,
      null
    );

    if (bmpEvents.length > 0 || displayBytesPts.length > 0) {
      const decodedBytesPts = bmpEvents
        .filter(e => isFiniteNumber(e.bmp.decodedBitmapBytes))
        .map(e => ({ tMs: e.tMs, value: e.bmp.decodedBitmapBytes }));

      let decodedCountPeak = null;
      let librariesPeak = null;
      let startupDecodedUncovered = null;
      let decodedImageScope = null;
      const spikeWindows = [];

      let observedWindowBuckets = 0;
      let observedTotalBuckets = 0;
      let winDecodes = 0;
      let winTotalMs = 0;
      let winMaxMs = 0;
      let winOver33 = 0;
      let winOver100 = 0;
      let winErrors = 0;
      let lastTotal = null;
      // W3-4 / G3-07: Pair late-decode disambiguation counters with the same terminal
      // snapshot as lastTotal (avoiding Math.max vs lastTotal mismatch across resets).
      let lastLateDisambigBmp = null;

      for (const e of bmpEvents) {
        const b = e.bmp;
        if (b.decodedImageScope) decodedImageScope = b.decodedImageScope;
        if (b.startupDecodedUncovered === true) startupDecodedUncovered = true;
        else if (startupDecodedUncovered === null && b.startupDecodedUncovered === false) {
          startupDecodedUncovered = false;
        }
        if (isFiniteNumber(b.decodedBitmapCount)) {
          decodedCountPeak =
            decodedCountPeak === null ? b.decodedBitmapCount : Math.max(decodedCountPeak, b.decodedBitmapCount);
        }
        if (isFiniteNumber(b.libraries)) {
          librariesPeak = librariesPeak === null ? b.libraries : Math.max(librariesPeak, b.libraries);
        }
        if (
          isFiniteNumber(b.lateDecodedObserved) ||
          isFiniteNumber(b.lateDecodeHookedCalls) ||
          isFiniteNumber(b.lateDecodedBeforeHook) ||
          isFiniteNumber(b.lateDecodedUnwrappedDelta)
        ) {
          lastLateDisambigBmp = b;
        }
        if (b.total) {
          observedTotalBuckets++;
          lastTotal = b.total;
        }
        if (b.window) {
          observedWindowBuckets++;
          winDecodes += b.window.decodes;
          winTotalMs += b.window.totalMs;
          if (b.window.maxMs > winMaxMs) winMaxMs = b.window.maxMs;
          winOver33 += b.window.over33;
          winOver100 += b.window.over100;
          winErrors += b.window.errors;
          if (b.window.over33 > 0 || b.window.over100 > 0) {
            spikeWindows.push({
              tMs: e.tMs,
              utc: e.utc,
              decodes: b.window.decodes,
              totalMs: round(b.window.totalMs, 3),
              maxMs: round(b.window.maxMs, 3),
              over33: b.window.over33,
              over100: b.window.over100,
              errors: b.window.errors
            });
          }
        }
      }

      const firstBmp = bmpEvents.length > 0 ? bmpEvents[0].bmp : null;
      const lastBmp = bmpEvents.length > 0 ? bmpEvents[bmpEvents.length - 1].bmp : null;
      const hasDecodeTelemetry = observedTotalBuckets > 0 || observedWindowBuckets > 0;

      const firstUseDecodeObj = hasDecodeTelemetry
        ? {
            decodes: lastTotal ? lastTotal.decodes : winDecodes,
            totalMs: round(lastTotal ? lastTotal.totalMs : winTotalMs, 3),
            maxMs: round(lastTotal ? lastTotal.maxMs : winMaxMs, 3),
            over33: lastTotal ? lastTotal.over33 : winOver33,
            over100: lastTotal ? lastTotal.over100 : winOver100,
            errors: lastTotal ? lastTotal.errors : winErrors,
            spikeWindows
          }
        : null;

      const terminalDisambig =
        lastLateDisambigBmp !== null
          ? {
              available: true,
              lateDecodedObserved: lastLateDisambigBmp.lateDecodedObserved,
              lateDecodeHookedCalls: lastLateDisambigBmp.lateDecodeHookedCalls,
              lateDecodedBeforeHook: lastLateDisambigBmp.lateDecodedBeforeHook,
              lateDecodedUnwrappedDelta: lastLateDisambigBmp.lateDecodedUnwrappedDelta,
              hookMatchesFirstUseCount:
                isFiniteNumber(lastLateDisambigBmp.lateDecodeHookedCalls) &&
                (lastLateDisambigBmp.total !== null || firstUseDecodeObj !== null)
                  ? lastLateDisambigBmp.lateDecodeHookedCalls ===
                    (lastLateDisambigBmp.total ? lastLateDisambigBmp.total.decodes : firstUseDecodeObj.decodes)
                  : null
            }
          : {
              available: false,
              lateDecodedObserved: null,
              lateDecodeHookedCalls: null,
              lateDecodedBeforeHook: null,
              lateDecodedUnwrappedDelta: null,
              hookMatchesFirstUseCount: null
            };

      // H03: Never fabricate 0 first-use decode metrics when bitmap telemetry was absent/disabled!
      projectorBitmaps = {
        samples: bmpEvents.length,
        bitmapTelemetryAvailable: bmpEvents.length > 0,
        finalBitmapProbe: projector.probes.some(p => p.final && p.bitmaps !== null),
        decodeTelemetryAvailable: hasDecodeTelemetry,
        decodedImageScope,
        startupDecodedUncovered,
        librariesPeak,
        decodedBitmapCountPeak: decodedCountPeak,
        decodedBitmapMiB: computeTrajectory(decodedBytesPts, { scale: 1 / MIB, digits: 2 }),
        displayBitmapCountPeak: displayCountPeak,
        displayBitmapMiB: computeTrajectory(displayBytesPts, { scale: 1 / MIB, digits: 2 }),
        pendingLateStart: firstBmp?.pendingLateCount ?? null,
        pendingLateEnd: lastBmp?.pendingLateCount ?? null,
        lateDecodedEnd: lastBmp?.lateDecodedCount ?? null,
        firstUseDecode: firstUseDecodeObj,
        lateDecodeDisambiguation: terminalDisambig
      };
    }
  }

  // DevStorage I/O summary (H04: read errors cleanly separated from writes!).
  let devStorage = null;
  if (
    projector &&
    (projector.storageWrites.length > 0 ||
      projector.storageSlowReads.length > 0 ||
      projector.storageReadErrors.length > 0)
  ) {
    const byOp = Object.create(null);
    const byResult = Object.create(null);
    const writeElapsed = [];
    const writeSpikes = [];
    let totalBytes = 0;
    let maxBytes = null;
    let over16 = 0;
    let over33 = 0;
    let over100 = 0;
    let errorCount = 0;

    for (const w of projector.storageWrites) {
      const op = w.op ?? 'unknown';
      const res = w.result ?? 'unknown';
      byOp[op] = (byOp[op] ?? 0) + 1;
      byResult[res] = (byResult[res] ?? 0) + 1;
      if (['conflict', 'unknown', 'unconfirmed', 'refused'].includes(res)) errorCount++;
      if (isFiniteNumber(w.bytes)) {
        totalBytes += w.bytes;
        maxBytes = maxBytes === null ? w.bytes : Math.max(maxBytes, w.bytes);
      }
      if (isFiniteNumber(w.elapsedMs)) {
        writeElapsed.push(w.elapsedMs);
        if (w.elapsedMs >= 16) over16++;
        if (w.elapsedMs >= 33) {
          over33++;
          writeSpikes.push({ tMs: w.tMs, utc: w.utc, op, result: res, bytes: w.bytes, elapsedMs: w.elapsedMs });
        }
        if (w.elapsedMs >= 100) over100++;
      }
    }

    const readElapsed = [];
    const readSpikes = [];
    let readMaxBytes = null;
    let readOver33 = 0;
    let readOver100 = 0;
    for (const r of projector.storageSlowReads) {
      if (isFiniteNumber(r.bytes)) {
        readMaxBytes = readMaxBytes === null ? r.bytes : Math.max(readMaxBytes, r.bytes);
      }
      if (isFiniteNumber(r.elapsedMs)) {
        readElapsed.push(r.elapsedMs);
        if (r.elapsedMs >= 33) {
          readOver33++;
          readSpikes.push({ tMs: r.tMs, utc: r.utc, bytes: r.bytes, elapsedMs: r.elapsedMs });
        }
        if (r.elapsedMs >= 100) readOver100++;
      }
    }

    devStorage = {
      writes: {
        count: projector.storageWrites.length,
        byOp,
        byResult,
        totalBytes,
        maxBytes,
        elapsedMs: summarizeDistribution(writeElapsed, 3),
        over16,
        over33,
        over100,
        errorCount,
        spikes: writeSpikes.sort((a, b) => b.elapsedMs - a.elapsedMs).slice(0, 10)
      },
      slowReads: {
        count: projector.storageSlowReads.length,
        maxBytes: readMaxBytes,
        elapsedMs: summarizeDistribution(readElapsed, 3),
        over33: readOver33,
        over100: readOver100,
        spikes: readSpikes.sort((a, b) => b.elapsedMs - a.elapsedMs).slice(0, 10)
      },
      readErrors: {
        count: projector.storageReadErrors.length,
        events: projector.storageReadErrors.slice(0, 20).map(e => ({
          tMs: e.tMs,
          utc: e.utc,
          result: e.result
        }))
      }
    };
  }

  const webview2Lineage =
    wv2LineageSamples > 0
      ? {
          available: true,
          samplesWithLineage: wv2LineageSamples,
          lineageStatusCounts,
          core: {
            maxProcessCount: wv2OwnerSeries.core.maxProcessCount,
            privateMiB: computeTrajectory(wv2OwnerSeries.core.privatePts, { scale: 1 / MIB, digits: 2 }),
            wsMiB: computeTrajectory(wv2OwnerSeries.core.wsPts, { scale: 1 / MIB, digits: 2 })
          },
          player: {
            maxProcessCount: wv2OwnerSeries.player.maxProcessCount,
            privateMiB: computeTrajectory(wv2OwnerSeries.player.privatePts, { scale: 1 / MIB, digits: 2 }),
            wsMiB: computeTrajectory(wv2OwnerSeries.player.wsPts, { scale: 1 / MIB, digits: 2 })
          },
          unknown: {
            maxProcessCount: wv2OwnerSeries.unknown.maxProcessCount,
            privateMiB: computeTrajectory(wv2OwnerSeries.unknown.privatePts, { scale: 1 / MIB, digits: 2 }),
            wsMiB: computeTrajectory(wv2OwnerSeries.unknown.wsPts, { scale: 1 / MIB, digits: 2 })
          },
          simultaneousWebView2PrivateMiB: computeTrajectory(wv2SimPrivatePts, { scale: 1 / MIB, digits: 2 }),
          simultaneousWebView2WsMiB: computeTrajectory(wv2SimWsPts, { scale: 1 / MIB, digits: 2 }),
          incompletePrivateSamples: wv2IncompletePrivateSamples,
          incompleteWsSamples: wv2IncompleteWsSamples,
          conservation: {
            checkedSamples: wv2LineageSamples,
            countViolations: wv2CountViolations,
            privateByteViolations: wv2PrivateByteViolations,
            wsByteViolations: wv2WsByteViolations,
            exact:
              wv2CountViolations === 0 &&
              wv2PrivateByteViolations === 0 &&
              wv2WsByteViolations === 0
          }
        }
      : {
          available: false,
          samplesWithLineage: 0,
          lineageStatusCounts: Object.create(null),
          core: null,
          player: null,
          unknown: null,
          simultaneousWebView2PrivateMiB: null,
          simultaneousWebView2WsMiB: null,
          incompletePrivateSamples: 0,
          incompleteWsSamples: 0,
          conservation: {
            checkedSamples: 0,
            countViolations: 0,
            privateByteViolations: 0,
            wsByteViolations: 0,
            exact: null
          }
        };

  return {
    processTree: {
      samples: prSamples.length,
      integrity,
      byRole,
      webview2Lineage,
      totals: {
        maxProcessCount: reportTree ? totalProcessCountPeak : null,
        privateMiB: computeTrajectory(totalPrivatePts, { scale: 1 / MIB, digits: 2 }),
        wsMiB: computeTrajectory(totalWsPts, { scale: 1 / MIB, digits: 2 }),
        handles: peakAndEnd(totalHandles),
        gdiHandles: peakAndEnd(totalGdi),
        userHandles: peakAndEnd(totalUser),
        pageFaultsDeltaTotal: reportTree ? totalPageFaultsDelta : null
      }
    },
    system: {
      totalPhysMiB: bytesToMiB(totalPhysBytes, 1),
      availPhysMiB: computeTrajectory(availPhysPts, { scale: 1 / MIB, digits: 1 }),
      commitTotalMiB: computeTrajectory(commitTotalPts, { scale: 1 / MIB, digits: 1 }),
      commitLimitMiB:
        commitLimitMin !== null && commitLimitMax !== null
          ? {
              min: bytesToMiB(commitLimitMin, 1),
              max: bytesToMiB(commitLimitMax, 1)
            }
          : null,
      minCommitHeadroomMiB: bytesToMiB(minCommitHeadroomBytes, 1)
    },
    clr: {
      gcGen0: counterDelta(gcGen0Vals),
      gcGen1: counterDelta(gcGen1Vals),
      gcGen2: counterDelta(gcGen2Vals),
      gcHeapMiB: computeTrajectory(gcHeapPts, { scale: 1 / MIB, digits: 2 }),
      gcPauseMs: counterDelta(gcPauseVals),
      threadPoolThreadsPeak: tpThreadsPeak,
      threadPoolPendingPeak: tpPendingPeak
    },
    audioV2,
    projectorBitmaps,
    devStorage
  };
}

function summarizeStallsAndFreezes(session) {
  const probes = session.freezeProbes;
  const byPhase = Object.create(null);
  const rttVals = [];
  let maxUiTickAgeMs = null;
  let maxProbePendingMs = null;
  const qsMap = new Map();
  const dirtyCounts = { guardian: 0, world: 0, webOverlay: 0 };
  const fgOwnershipCounts = Object.create(null);
  let fgNotCoreCount = 0;
  const driftCounts = { sessionDrift: 0, rawNotificationDrift: 0, inDeactivateDebounce: 0 };
  const recoveryCounts = { recoveryCover: 0, recoveryWaiting: 0, waitReasons: Object.create(null) };
  const silentDeltaSum = Object.create(null);
  const silentMaxTotal = Object.create(null);
  // W3-2 passive cover/timer/transition diagnostics (#130).
  const coverAgeVals = [];
  const compTickAgeVals = [];
  const transTickAgeVals = [];
  let passiveFieldsObserved = false;
  let hasRecoveryDemandField = false;
  let demandTrueCount = 0;
  let demandFalseCount = 0;
  let coverWithoutDemandEvents = 0;
  let coverWithDemandEvents = 0;
  let coverWithDemandWaitingEvents = 0;
  let hasTransitionActiveField = false;
  let transitionActiveEvents = 0;
  const transitionPhaseCounts = Object.create(null);

  const staleEpisodes = [];
  let openStale = null;

  for (const fp of probes) {
    byPhase[fp.phase] = (byPhase[fp.phase] ?? 0) + 1;
    if (isFiniteNumber(fp.uiTickAgeMs)) {
      maxUiTickAgeMs = maxUiTickAgeMs === null ? fp.uiTickAgeMs : Math.max(maxUiTickAgeMs, fp.uiTickAgeMs);
    }
    if (isFiniteNumber(fp.probeRttMs)) rttVals.push(fp.probeRttMs);
    if (isFiniteNumber(fp.probePendingMs)) {
      maxProbePendingMs =
        maxProbePendingMs === null ? fp.probePendingMs : Math.max(maxProbePendingMs, fp.probePendingMs);
    }
    if (fp.queueStatusDecoded) {
      const k = fp.queueStatusDecoded.hex;
      if (!qsMap.has(k)) {
        qsMap.set(k, { ...fp.queueStatusDecoded, count: 0 });
      }
      qsMap.get(k).count++;
    }
    if (fp.dirtyGuardian === true) dirtyCounts.guardian++;
    if (fp.dirtyWorld === true) dirtyCounts.world++;
    if (fp.dirtyWebOverlay === true) dirtyCounts.webOverlay++;
    if (fp.sessionForegroundOwnership) {
      fgOwnershipCounts[fp.sessionForegroundOwnership] =
        (fgOwnershipCounts[fp.sessionForegroundOwnership] ?? 0) + 1;
    }
    if (fp.foregroundOwnedByCore === false) fgNotCoreCount++;
    if (fp.sessionDrift === true) driftCounts.sessionDrift++;
    if (fp.rawNotificationDrift === true) driftCounts.rawNotificationDrift++;
    if (fp.inDeactivateDebounce === true) driftCounts.inDeactivateDebounce++;
    if (fp.recoveryCover === true) recoveryCounts.recoveryCover++;
    if (fp.recoveryWaiting === true) recoveryCounts.recoveryWaiting++;
    if (fp.recoveryWaitReason) {
      recoveryCounts.waitReasons[fp.recoveryWaitReason] =
        (recoveryCounts.waitReasons[fp.recoveryWaitReason] ?? 0) + 1;
    }
    // W3-2 passive fields
    if (isFiniteNumber(fp.recoveryCoverAgeMs)) {
      passiveFieldsObserved = true;
      coverAgeVals.push(fp.recoveryCoverAgeMs);
    }
    if (isFiniteNumber(fp.lastCompositorTickAgeMs)) {
      passiveFieldsObserved = true;
      compTickAgeVals.push(fp.lastCompositorTickAgeMs);
    }
    if (typeof fp.recoveryDemand === 'boolean') {
      passiveFieldsObserved = true;
      hasRecoveryDemandField = true;
      if (fp.recoveryDemand) demandTrueCount++;
      else demandFalseCount++;
      // G3-06: Report factual demand/waiting combinations without over-attributing non-demand covers to panelTakeover.
      if (fp.recoveryCover === true) {
        if (fp.recoveryDemand) {
          coverWithDemandEvents++;
          if (fp.recoveryWaiting === true) coverWithDemandWaitingEvents++;
        } else {
          coverWithoutDemandEvents++;
        }
      }
    }
    if (typeof fp.transitionActive === 'boolean') {
      passiveFieldsObserved = true;
      hasTransitionActiveField = true;
      if (fp.transitionActive) transitionActiveEvents++;
    }
    if (fp.transitionPhase !== null) {
      passiveFieldsObserved = true;
      transitionPhaseCounts[fp.transitionPhase] = (transitionPhaseCounts[fp.transitionPhase] ?? 0) + 1;
    }
    if (isFiniteNumber(fp.lastTransitionTimerTickAgeMs)) {
      passiveFieldsObserved = true;
      transTickAgeVals.push(fp.lastTransitionTimerTickAgeMs);
    }
    if (fp.silentCounters?.delta) {
      for (const [k, v] of Object.entries(fp.silentCounters.delta)) {
        if (isFiniteNumber(v)) silentDeltaSum[k] = (silentDeltaSum[k] ?? 0) + v;
      }
    }
    if (fp.silentCounters?.total) {
      for (const [k, v] of Object.entries(fp.silentCounters.total)) {
        if (isFiniteNumber(v)) {
          silentMaxTotal[k] = silentMaxTotal[k] === undefined ? v : Math.max(silentMaxTotal[k], v);
        }
      }
    }

    if (fp.phase === 'stale_enter') {
      if (openStale) staleEpisodes.push(openStale);
      openStale = {
        startTMs: fp.tMs,
        endTMs: null,
        wallMs: null,
        maxUiTickAgeMs: fp.uiTickAgeMs ?? 0,
        sessionForegroundOwnership: fp.sessionForegroundOwnership,
        closed: false
      };
    } else if (fp.phase === 'stale_tick' && openStale) {
      if (isFiniteNumber(fp.uiTickAgeMs) && fp.uiTickAgeMs > openStale.maxUiTickAgeMs) {
        openStale.maxUiTickAgeMs = fp.uiTickAgeMs;
      }
    } else if (fp.phase === 'stale_exit') {
      if (openStale) {
        openStale.endTMs = fp.tMs;
        if (isFiniteNumber(openStale.startTMs) && isFiniteNumber(fp.tMs)) {
          openStale.wallMs = round(Math.max(0, fp.tMs - openStale.startTMs), 2);
        }
        openStale.closed = true;
        staleEpisodes.push(openStale);
        openStale = null;
      } else {
        staleEpisodes.push({
          startTMs: null,
          endTMs: fp.tMs,
          wallMs: null,
          maxUiTickAgeMs: fp.uiTickAgeMs ?? null,
          sessionForegroundOwnership: fp.sessionForegroundOwnership,
          closed: true
        });
      }
    }
  }
  if (openStale) staleEpisodes.push(openStale);

  const triggersByType = Object.create(null);
  let maxSuppressed = 0;
  let maxOverwritten = 0;
  let totalInvalidEntries = 0;
  const decodedEpisodes = session.flightRecorderDumps.map(dump => {
    triggersByType[dump.trigger] = (triggersByType[dump.trigger] ?? 0) + 1;
    if (dump.suppressedCount > maxSuppressed) maxSuppressed = dump.suppressedCount;
    if (dump.overwrittenEntries > maxOverwritten) maxOverwritten = dump.overwrittenEntries;
    totalInvalidEntries += dump.invalidEntries ?? 0;

    const kindCounts = Object.create(null);
    let maxUiTickDeltaMs = null;
    let maxWatchdogDeltaMs = null;
    let maxCompIntervalMs = null;
    let maxCompGapMs = null;
    let maxAs2FrameMs = null;
    const freezePhases = new Set();

    for (const e of dump.entries) {
      kindCounts[e.kind] = (kindCounts[e.kind] ?? 0) + 1;
      if (e.kind === 'ui_tick' && isFiniteNumber(e.tickDeltaMs)) {
        maxUiTickDeltaMs =
          maxUiTickDeltaMs === null ? e.tickDeltaMs : Math.max(maxUiTickDeltaMs, e.tickDeltaMs);
      } else if (e.kind === 'watchdog_tick' && isFiniteNumber(e.watchdogDeltaMs)) {
        maxWatchdogDeltaMs =
          maxWatchdogDeltaMs === null
            ? e.watchdogDeltaMs
            : Math.max(maxWatchdogDeltaMs, e.watchdogDeltaMs);
      } else if (e.kind === 'compositor_sample') {
        if (isFiniteNumber(e.intervalMaxMs)) {
          maxCompIntervalMs =
            maxCompIntervalMs === null
              ? e.intervalMaxMs
              : Math.max(maxCompIntervalMs, e.intervalMaxMs);
        }
        if (isFiniteNumber(e.longestNoNewWorldMs)) {
          maxCompGapMs =
            maxCompGapMs === null
              ? e.longestNoNewWorldMs
              : Math.max(maxCompGapMs, e.longestNoNewWorldMs);
        }
      } else if (e.kind === 'as2_sample' && isFiniteNumber(e.maxFrameMs)) {
        maxAs2FrameMs = maxAs2FrameMs === null ? e.maxFrameMs : Math.max(maxAs2FrameMs, e.maxFrameMs);
      } else if (e.kind === 'freeze_probe' && e.phase) {
        freezePhases.add(e.phase);
      }
    }

    return {
      dumpSeq: dump.dumpSeq,
      tMs: dump.tMs,
      utc: dump.utc,
      trigger: dump.trigger,
      triggerValueMs: dump.triggerValueMs,
      thresholdMs: dump.thresholdMs,
      requestedWindowSec: dump.requestedWindowSec,
      actualSpanSec: dump.actualSpanSec,
      declaredEntryCount: dump.declaredEntryCount,
      entryCount: dump.entryCount,
      invalidEntries: dump.invalidEntries ?? 0,
      overwrittenEntries: dump.overwrittenEntries,
      suppressedCount: dump.suppressedCount,
      kindCounts,
      highlights: {
        maxUiTickDeltaMs: maxUiTickDeltaMs !== null ? round(maxUiTickDeltaMs, 2) : null,
        maxWatchdogDeltaMs: maxWatchdogDeltaMs !== null ? round(maxWatchdogDeltaMs, 2) : null,
        maxCompositorIntervalMs: maxCompIntervalMs !== null ? round(maxCompIntervalMs, 2) : null,
        maxCompositorGapMs: maxCompGapMs !== null ? round(maxCompGapMs, 2) : null,
        maxAs2FrameMs: maxAs2FrameMs !== null ? round(maxAs2FrameMs, 2) : null,
        freezePhases: [...freezePhases]
      },
      entries: dump.entries
    };
  });

  return {
    freezeProbe: {
      totalEvents: probes.length,
      byPhase,
      maxUiTickAgeMs,
      probeRttMs: summarizeDistribution(rttVals, 3),
      maxProbePendingMs: maxProbePendingMs !== null ? round(maxProbePendingMs, 3) : null,
      queueStatusObserved: [...qsMap.values()],
      dirtyCounts,
      foregroundOwnershipCounts: fgOwnershipCounts,
      foregroundNotCoreCount: fgNotCoreCount,
      driftCounts,
      recoveryCounts,
      passiveTimerDiagnostics: {
        available: passiveFieldsObserved,
        recoveryCoverAgeMs: summarizeDistribution(coverAgeVals, 3),
        lastCompositorTickAgeMs: summarizeDistribution(compTickAgeVals, 3),
        recoveryDemandCounts: hasRecoveryDemandField
          ? {
              demandTrue: demandTrueCount,
              demandFalse: demandFalseCount,
              coverWithDemandEvents,
              coverWithoutDemandEvents,
              coverWithDemandWaitingEvents
            }
          : null,
        transitionActiveEvents: hasTransitionActiveField ? transitionActiveEvents : null,
        transitionPhaseCounts,
        lastTransitionTimerTickAgeMs: summarizeDistribution(transTickAgeVals, 3)
      },
      silentCountersDeltaSum: silentDeltaSum,
      silentCountersMaxTotal: silentMaxTotal,
      staleEpisodes
    },
    flightRecorder: {
      dumpCount: decodedEpisodes.length,
      maxSuppressedCount: maxSuppressed,
      maxOverwrittenEntries: maxOverwritten,
      invalidEntriesTotal: totalInvalidEntries,
      worldGapZeroNote:
        decodedEpisodes.length > 0
          ? 'flight_recorder encodes unavailable worldGap as 0; consult compositor.worldGap.worldGapAvailable'
          : null,
      triggersByType,
      episodes: decodedEpisodes
    }
  };
}

export function buildSummary(session, projector = null) {
  const alignment = alignProjectorTimeline(session, projector);
  return {
    header: summarizeHeaderAndIdentity(session, projector, alignment),
    lifecycle: summarizeStartupAndTeardown(session, projector),
    pacing: summarizeFrameAndCompositorPacing(session, projector),
    resources: summarizeMemoryAndResources(session, projector),
    stalls: summarizeStallsAndFreezes(session)
  };
}

export function formatSummaryText(summary) {
  const lines = [];
  const h = summary.header;
  const lc = summary.lifecycle;
  const p = summary.pacing;
  const r = summary.resources;
  const st = summary.stalls;

  lines.push('========================================================================');
  lines.push('1. SESSION HEADER & RUNTIME IDENTITY');
  lines.push('========================================================================');
  lines.push(
    `  runId=${h.runId ?? 'n/a'}  sessionId=${h.sessionId ?? 'n/a'}  pid=${h.pid ?? 'n/a'}  schema=${h.schema}`
  );
  lines.push(
    `  runtimeMode=${h.runtimeMode ?? 'n/a'}  backendMode=${h.backendMode ?? 'n/a'}  compositorRoute=${h.compositorRoute ?? 'n/a'}${h.projectorRoute ? ` (projector=${h.projectorRoute})` : ''}`
  );
  lines.push(
    `  buildIdentity=${h.buildIdentity ?? `n/a (${h.buildIdentityReason ?? 'missing'})`}  coreVer=${h.coreFileVersion ?? 'n/a'}`
  );
  lines.push(
    `  payloadClosure=${h.payloadClosureHash ?? 'n/a'}  webView=${h.webViewVersion ?? 'n/a'}  gpuPref=${h.gpuPreferenceMode ?? 'n/a'}`
  );
  lines.push(
    `  player=${h.flashPlayerLeaf ?? 'n/a'} (is64Bit=${h.flashPlayerIs64Bit ?? 'n/a'})  core64=${h.is64BitProcess ?? 'n/a'}  os64=${h.is64BitOS ?? 'n/a'}  cpus=${h.processorCount ?? 'n/a'}`
  );
  lines.push(
    `  flags: directVisualCombatFxSuppressed=${h.directVisualCombatFxSuppressed ?? 'n/a'}  trigger=${h.triggerEnabled ?? 'n/a'}  panelTiming=${h.panelTimingEnabled ?? 'n/a'}  hudProfile=${h.hudProfileRequested ?? 'n/a'}  deep=${h.profileDeepRequested ?? 'n/a'}`
  );
  if (h.gpuRoot != null || h.rootPace !== undefined) lines.push('  controls: ' + formatPacing(h));
  if (h.frameSource.playerVersion)
    lines.push('  main player=' + h.frameSource.playerVersion + ' receipts=' + JSON.stringify(h.frameSource.playerVersions));
  for (const issue of [...h.frameSource.versionIssues, ...h.frameSource.pacingIssues]) lines.push('  INVALID: ' + issue);
  for (const warning of h.frameSource.warnings) lines.push('  WARNING: ' + warning);
  if (h.devSettings.present) {
    const ds = h.devSettings;
    if (h.frameSource.gpuPresent || h.gpuRoot !== null) {
      const src = h.frameSource;
      lines.push(`  source: gpuWorld=${ds.gpuWorld} gpuRoot=${h.gpuRoot} consumed=${src.consumed} peakCounters=${JSON.stringify(src.peakCounters)}`);
      if (src.warmup.probes) lines.push(`  projector: prewarm=${src.warmup.probes} before ${formatNum(src.warmup.excludeBeforeMs,1,'ms')} active=${src.activeProbes} buffers=${src.projectorBuffers} quality=${src.qualityAndSamples}`);
      if (src.issues.length) lines.push('  source evidence: ' + src.issues.join(' | '));
    }
    lines.push(
      `  dev-settings (n=${ds.count}${ds.hasConflict ? ' CONFLICT!' : ''}): imageDecoding=${ds.imageDecoding ?? 'n/a'} (imagesAtUse=${ds.imagesAtUse})  drawer=${ds.drawer ?? 'n/a'} (autoReady=${ds.autoDrawerReady})  visual=${ds.visual}  phaseProfile=${ds.phaseProfile}  deProfile=${ds.deProfile}  skipUnchanged=${ds.skipUnchanged}`
    );
  } else if (h.projectorSource) {
    lines.push('  dev-settings: MISSING in attached projector log!');
  }

  const align = h.timeline.alignment;
  lines.push(
    `  timeline: duration=${formatNum(h.timeline.durationSec, 2, 's')}  tMs=[${formatNum(h.timeline.tMsMin, 1)} .. ${formatNum(h.timeline.tMsMax, 1)}]  projectorAlign=${align.status}${align.clockDriftMs !== null ? ` (drift=${formatNum(align.clockDriftMs, 1, 'ms')})` : ''}`
  );
  for (const w of align.warnings) {
    lines.push(`  [ALIGN WARN] ${w}`);
  }

  const ig = h.integrity;
  lines.push(
    `  integrity: parsed=${ig.parsedCount}/${ig.lineCount}  malformed=${ig.malformedLines}  seqGaps=${ig.writeSeqGaps}  invalidSeq=${ig.invalidWriteSeq}  invalidEnvelopes=${ig.invalidEnvelopes}  boundaryErrors=${ig.boundaryErrors}  end=${ig.hasSessionEnd}  truncated=${ig.truncated} (droppedAfterCap=${ig.droppedAfterCap})  drops=${ig.totalDrops}`
  );
  if (ig.packagerTailGapCount > 0) {
    lines.push(
      `  [TAIL GAP] Partial session, tail-truncated ${ig.packagerTailGapCount} time(s), omitted=${ig.packagerTailGapBytes} B`
    );
  }
  if (
    ig.projector &&
    (ig.projector.completenessStatus !== 'complete' ||
      ig.projector.oversizedEvents > 0 ||
      ig.projector.errors > 0 ||
      (ig.projector.telemetryDrops ?? 0) > 0 ||
      (ig.projector.byteDrops ?? 0) > 0)
  ) {
    lines.push(
      `  [PROJECTOR INTEGRITY] status=${ig.projector.completenessStatus}  tailGaps=${ig.projector.packagerTailGapCount}  omittedBytes=${ig.projector.packagerTailGapBytes ?? 'unknown'}  receiptLoss=${ig.projector.receiptLossCount}  telemetryDrops=${ig.projector.telemetryDrops ?? 'n/a'}  byteDrops=${ig.projector.byteDrops ?? 'n/a'}  oversized=${ig.projector.oversizedEvents}  errors=${ig.projector.errors}  phaseDropped=${ig.projector.phaseProfileDroppedRows}`
    );
  }

  lines.push('');
  lines.push('========================================================================');
  lines.push('2. STARTUP & TEARDOWN SPANS');
  lines.push('========================================================================');
  if (lc.startupSpans.length > 0) {
    lines.push(`  startup spans (${lc.startupSpans.length}):`);
    for (const s of lc.startupSpans.slice(0, 12)) {
      lines.push(
        `    - ${s.name}: ${formatNum(s.durationMs, 2, 'ms')} @ t=${formatNum(s.tMs, 1, 'ms')}${s.detail ? ` (${s.detail})` : ''}`
      );
    }
  } else {
    lines.push(`  startup spans: none (total spans=${lc.totalSpans}, marks=${lc.totalMarks})`);
  }

  const td = lc.teardown;
  lines.push(`  teardown spans (total=${td.totalEvents}):`);
  for (const comp of ['help_surface', 'intel_surface', 'web_overlay', 'world_compositor']) {
    const info = td.byComponent[comp];
    if (!info) continue;
    const phaseParts = Object.entries(info.phases).map(
      ([ph, m]) =>
        `${ph}:n=${m.count}/max=${formatNum(m.maxMs, 2, 'ms')}${m.uncleanCount > 0 ? `/unclean=${m.uncleanCount}` : ''}${m.lastDetail ? `[${m.lastDetail}]` : ''}`
    );
    lines.push(`    - ${comp}: ${phaseParts.join(' | ')}`);
  }
  if (td.highlights.webViewDispose.orphanBegin) {
    lines.push(
      '    [WARN] web_overlay recorded webview_dispose BEGIN without completion (possible hang/abort)!'
    );
  }
  if (td.projectorShutdown) {
    const ps = td.projectorShutdown;
    lines.push(
      `  projector shutdown: ack=${ps.ackPresent}  clean=${ps.clean}  elapsed=${formatNum(ps.elapsedMs, 1, 'ms')}  exitCode=${ps.exitCode ?? 'n/a'}  visualHudFault=${ps.visualHudFault ?? 'n/a'}  timeoutUnknown=${ps.timeoutUnknown}`
    );
  }

  lines.push('');
  lines.push('========================================================================');
  lines.push('3. FRAME & COMPOSITOR PACING');
  lines.push('========================================================================');
  const rs = p.render;
  lines.push(
    `  render_sample: total=${rs.totalSamples}  gate=ready:${rs.readySamples}  gates=${JSON.stringify(rs.gateBreakdown)}`
  );
  if (p.perfSamples && rs.totalSamples === 0) {
    const ps = p.perfSamples;
    lines.push(
      `  perf_sample (host_f_ingress): n=${ps.count}  sourceFps(p50=${formatNum(ps.sourceFps.p50, 2)}/min=${formatNum(ps.sourceFps.min, 2)})  acceptedFps(p50=${formatNum(ps.acceptedFps.p50, 2)}/min=${formatNum(ps.acceptedFps.min, 2)})`
    );
  }
  for (const [label, win] of [
    ['overall', rs.overall],
    ['head20%', rs.head],
    ['tail20%', rs.tail],
    ...rs.byScene.map(s => [`scene=${s.scene ?? '?'} frames=${s.frames ?? '?'} tierMs=${JSON.stringify(s.tierDurationMs)}`, s])
  ]) {
    if (win.samples === 0) continue;
    lines.push(
      `  [${label}] n=${win.samples} (${formatNum(win.durationSec, 1, 's')})  fps(w=${formatNum(win.weightedFps, 2)}/p50=${formatNum(win.fps.p50, 2)}/min=${formatNum(win.fps.min, 2)})  maxFrameMs(p50=${formatNum(win.maxFrameMs.p50, 1)}/p95=${formatNum(win.maxFrameMs.p95, 1)}/p99=${formatNum(win.maxFrameMs.p99, 1)}/max=${formatNum(win.maxFrameMs.max, 1)})  >=67ms:${win.over67Samples}  >=100ms:${win.over100Samples}  longFrames:${win.longFramesTotal}`
    );
  }

  if (rs.resolutionTimeline.length) {
    lines.push(`  render_schedule_presented: ${rs.resolutionTimeline.map(s => `${s.size}@${s.tMs}ms`).join(' -> ')}`);
  }
  const c = p.compositor;
  if (c.samples > 0) {
    lines.push(
      `  compositor (pop=${c.population}): samples=${c.samples} (ready=${c.readySamples})  routes=${c.routes.join(',') || 'n/a'}  src=${c.sourceResolutions.join(',') || 'n/a'} -> out=${c.outputResolutions.join(',') || 'n/a'}  cpuReadbacks=${c.cpuReadbacksMax ?? 0}`
    );
    lines.push(
      `    intervalMaxMs(p50=${formatNum(c.intervalMaxMs.p50, 1)}/p95=${formatNum(c.intervalMaxMs.p95, 1)}/max=${formatNum(c.intervalMaxMs.max, 1)})  submitP95Max=${formatNum(c.submitP95Ms.max, 2, 'ms')}  presentP95Max=${formatNum(c.presentP95Ms.max, 2, 'ms')}  physicalScanoutVerified=${c.physicalScanoutVerified}`
    );
    const wg = c.worldGap;
    if (wg.worldGapAvailable) {
      lines.push(
        `    worldGapAvailable=true (${wg.availableSamples}/${wg.availableSamples + wg.unavailableSamples})  longestNoNewWorldMs(p50=${formatNum(wg.longestNoNewWorldMs.p50, 1)}/p95=${formatNum(wg.longestNoNewWorldMs.p95, 1)}/p99=${formatNum(wg.longestNoNewWorldMs.p99, 1)}/max=${formatNum(wg.longestNoNewWorldMs.max, 1)})  sessionLongest=${formatNum(wg.sessionLongestNoNewWorldMs, 1, 'ms')}  over67=${wg.noNewWorldOver67 ?? 0}  over100=${wg.noNewWorldOver100 ?? 0}  over250=${wg.noNewWorldOver250 ?? 0}  excess67Total=${formatNum(wg.excess67MsTotal, 1, 'ms')}`
      );
    } else {
      lines.push(
        `    worldGapAvailable=false (native ProbeGetWorldGapStats absent on all ${wg.unavailableSamples} samples)`
      );
    }
  }

  if (p.projectorPhaseProfile && p.projectorPhaseProfile.reports > 0) {
    const pp = p.projectorPhaseProfile;
    lines.push(
      `  projector phase-profile: reports=${pp.reports} rows=${pp.totalRows} dropped=${pp.droppedRows} seqGaps=${pp.seqGaps} busy>=67ms:${pp.busyOver67 ?? 'n/a'} busy>=100ms:${pp.busyOver100 ?? 'n/a'}`
    );
    lines.push(
      `    stages(p95/max ms): advance=${formatNum(pp.stages.advance.p95, 1)}/${formatNum(pp.stages.advance.max, 1)}  draw=${formatNum(pp.stages.draw.p95, 1)}/${formatNum(pp.stages.draw.max, 1)}  flush=${formatNum(pp.stages.flush.p95, 1)}/${formatNum(pp.stages.flush.max, 1)}  busy=${formatNum(pp.stages.busy.p95, 1)}/${formatNum(pp.stages.busy.max, 1)}`
    );
  }

  if (rs.topWorstFrames.length > 0) {
    lines.push(`  top ${rs.topWorstFrames.length} worst frames (${rs.worstScope}):`);
    for (let i = 0; i < rs.topWorstFrames.length; i++) {
      const wf = rs.topWorstFrames[i];
      let bdText = '';
      if (wf.as2Breakdown) {
        const b = wf.as2Breakdown;
        if (b.complete) {
          bdText = ` | AS2v3[task=${b.taskMs} nav=${b.unitsNavMs} wave=${b.sceneWaveMs} btw=${b.betweenMs} fx=${b.fxFlushMs} idle=${b.renderIdleMs} dom=${b.dominantBucket}${b.sumMatchesMaxFrame === false ? ' SUM_MISMATCH!' : ''}]`;
        } else {
          bdText = ` | AS2v3[INCOMPLETE missing=${b.missingBuckets.join(',')}]`;
        }
      }
      lines.push(
        `    #${i + 1} max=${formatNum(wf.maxFrameMs, 1, 'ms')}  fps=${formatNum(wf.fps, 1)}  long=${wf.longFrames ?? 0}  scene=${wf.scene ?? '?'}  q=${wf.quality ?? '?'}  t=${formatNum(wf.tMs, 1, 'ms')}${bdText}`
      );
    }
  }

  lines.push('');
  lines.push('========================================================================');
  lines.push('4. MEMORY, RESOURCES, AUDIO & STORAGE');
  lines.push('========================================================================');
  const pt = r.processTree;
  if (pt.samples > 0) {
    const fmtTraj = tr =>
      `start=${formatNum(tr.start, 1)} peak=${formatNum(tr.peak, 1)} end=${formatNum(tr.end, 1)} slope=${formatNum(tr.slopePerMin, 2)} MiB/min`;
    lines.push(`  process tree (${pt.samples} samples, maxProcs=${pt.totals.maxProcessCount ?? 'n/a'}):`);
    const ig = pt.integrity;
    if (ig?.systemTreeConflictSamples || ig?.incompleteSnapshotSamples || ig?.invalidCoverageSamples) {
      lines.push(`    [INVALID] process tree totals withheld: Windows system subtree=${ig.systemTreeConflictSamples}, incomplete snapshots=${ig.incompleteSnapshotSamples}, malformed coverage=${ig.invalidCoverageSamples}`);
    }
    if (ig?.samplesWithCoverage) {
      lines.push(`    tree coverage (${ig.samplesWithCoverage} samples): ${PRUNED_BRANCH_KEYS.map(key => key + '=' + ig[key]).join(' ')}`);
    }
    lines.push(
      `    TOTAL    Priv[${fmtTraj(pt.totals.privateMiB)}]  handlesPeak=${pt.totals.handles.peak ?? 'n/a'}  GDI=${pt.totals.gdiHandles.peak ?? 'n/a'}  USER=${pt.totals.userHandles.peak ?? 'n/a'}`
    );
    for (const role of ['core', 'player', 'webview2', 'child']) {
      const info = pt.byRole[role];
      if (!info) continue;
      lines.push(
        `    ${role.padEnd(8)} (n<=${info.maxProcessCount}, 64b=${info.is64Bit ?? '?'}) Priv[${fmtTraj(info.privateMiB)}]  WS peak=${formatNum(info.wsMiB.peak, 1)}  GDI=${info.gdiHandles.peak ?? 'n/a'}  USER=${info.userHandles.peak ?? 'n/a'}  CPU peak=${formatNum(info.cpuPct.peak, 1, '%')}`
      );
    }
    if (pt.webview2Lineage?.available) {
      const wl = pt.webview2Lineage;
      lines.push(
        `    webview2 lineage (simultaneous Priv peak=${formatNum(wl.simultaneousWebView2PrivateMiB.peak, 1)} MiB, conservation=${wl.conservation.exact ? 'EXACT' : 'VIOLATION!'}):`
      );
      for (const owner of ['core', 'player', 'unknown']) {
        const oi = wl[owner];
        if (!oi || oi.maxProcessCount === 0) continue;
        lines.push(
          `      - wv2_${owner.padEnd(7)} (n<=${oi.maxProcessCount}) Priv[${fmtTraj(oi.privateMiB)}]  WS peak=${formatNum(oi.wsMiB.peak, 1)}`
        );
      }
      if (Object.keys(wl.lineageStatusCounts).length > 0) {
        lines.push(`      lineageStatus=${JSON.stringify(wl.lineageStatusCounts)}`);
      }
    }
    const sys = r.system;
    lines.push(
      `  system: totalPhys=${formatNum(sys.totalPhysMiB, 0, ' MiB')}  availPhys(start=${formatNum(sys.availPhysMiB.start, 0)}/min=${formatNum(sys.availPhysMiB.min, 0)}/end=${formatNum(sys.availPhysMiB.end, 0)} MiB)  commit(peak=${formatNum(sys.commitTotalMiB.peak, 0)}/${formatNum(sys.commitLimitMiB?.max, 0)} MiB, minHeadroom=${formatNum(sys.minCommitHeadroomMiB, 0)} MiB)`
    );
    const clr = r.clr;
    lines.push(
      `  CLR GC: gen0=${clr.gcGen0.start ?? '?'}->${clr.gcGen0.end ?? '?'} (+${clr.gcGen0.delta ?? '?'})  gen1=+${clr.gcGen1.delta ?? '?'}  gen2=+${clr.gcGen2.delta ?? '?'}  heapPeak=${formatNum(clr.gcHeapMiB.peak, 2, ' MiB')}  pauseDelta=${formatNum(clr.gcPauseMs.delta, 2, 'ms')}  tpThreadsPeak=${clr.threadPoolThreadsPeak ?? 'n/a'}`
    );
  } else {
    lines.push('  process tree: no process_resources samples');
  }

  if (r.audioV2) {
    const a = r.audioV2;
    lines.push(
      `  AudioV2 (${a.samples} samples, ${a.meters.meterSemantics}): ready=${a.readyLatest}  gen=${a.audioReadyGenerationEnd}/${a.deviceGenerationEnd} (chg=${a.audioReadyGenerationChanges}/${a.deviceGenerationChanges})  loaded=${a.loadedSfx ?? '?'} failed=${a.failedSfx ?? '?'}  sfxPlayed=${a.sfxPlayed ?? '?'} throttled=${a.sfxThrottled ?? 0} startFail=${a.sfxStartFailure ?? 0} drops(rec=${a.sfxRecoveryDrops ?? 0}/pre=${a.sfxPreReadyDrops ?? 0}/stale=${a.sfxStaleGenDrops ?? 0}/unk=${a.sfxUnknownId ?? 0})`
    );
  }

  if (r.projectorBitmaps) {
    const bm = r.projectorBitmaps;
    const fu = bm.firstUseDecode;
    lines.push(
      `  Projector bitmaps (bmpSamples=${bm.samples}, finalProbe=${bm.finalBitmapProbe}, scope=${bm.decodedImageScope ?? 'n/a'}, startupUncovered=${bm.startupDecodedUncovered ?? 'n/a'}):`
    );
    lines.push(
      `    decodedMiB(start=${formatNum(bm.decodedBitmapMiB.start, 2)}/peak=${formatNum(bm.decodedBitmapMiB.peak, 2)}/end=${formatNum(bm.decodedBitmapMiB.end, 2)})  displayPeak=${formatNum(bm.displayBitmapMiB.peak, 2, ' MiB')}  pendingLate=${bm.pendingLateStart ?? '?'}->${bm.pendingLateEnd ?? '?'}  lateDecoded=${bm.lateDecodedEnd ?? '?'}`
    );
    if (fu) {
      lines.push(
        `    first-use decodes: count=${fu.decodes}  total=${formatNum(fu.totalMs, 1, 'ms')}  max=${formatNum(fu.maxMs, 1, 'ms')}  >33ms=${fu.over33}  >100ms=${fu.over100}  errors=${fu.errors}`
      );
    } else {
      lines.push('    first-use decodes: unavailable (bitmap telemetry absent/disabled in probes)');
    }
    if (bm.lateDecodeDisambiguation?.available) {
      const ld = bm.lateDecodeDisambiguation;
      lines.push(
        `    late-decode disambiguation: observed=${ld.lateDecodedObserved ?? 'n/a'}  hookedCalls=${ld.lateDecodeHookedCalls ?? 'n/a'}  beforeHook=${ld.lateDecodedBeforeHook ?? 'n/a'}  unwrappedDelta=${ld.lateDecodedUnwrappedDelta ?? 'n/a'}`
      );
    }
  }

  if (r.devStorage) {
    const ds = r.devStorage;
    lines.push(
      `  DevStorage: writes=${ds.writes.count} (p95=${formatNum(ds.writes.elapsedMs.p95, 2, 'ms')}/max=${formatNum(ds.writes.elapsedMs.max, 2, 'ms')} >=33ms:${ds.writes.over33} >=100ms:${ds.writes.over100} err:${ds.writes.errorCount})  slowReads(>=8ms)=${ds.slowReads.count} (max=${formatNum(ds.slowReads.elapsedMs.max, 2, 'ms')} >=33ms:${ds.slowReads.over33} >=100ms:${ds.slowReads.over100})  readErrors=${ds.readErrors.count}`
    );
  }

  lines.push('');
  lines.push('========================================================================');
  lines.push('5. STALL, FREEZE & FLIGHT RECORDER REPORT');
  lines.push('========================================================================');
  const fp = st.freezeProbe;
  if (fp.totalEvents > 0) {
    lines.push(
      `  freeze_probe: total=${fp.totalEvents}  phases=${JSON.stringify(fp.byPhase)}  maxUiTickAge=${formatNum(fp.maxUiTickAgeMs, 0, 'ms')}  probeRtt(p50=${formatNum(fp.probeRttMs.p50, 2)}/p95=${formatNum(fp.probeRttMs.p95, 2)}/max=${formatNum(fp.probeRttMs.max, 2)} ms)  maxPending=${formatNum(fp.maxProbePendingMs, 1, 'ms')}`
    );
    if (fp.queueStatusObserved.length > 0) {
      const qsDesc = fp.queueStatusObserved
        .map(q => `${q.hex}[${q.flags.join('|') || 'NONE'}]x${q.count}`)
        .join(', ');
      lines.push(`    GetQueueStatus HIWORD: ${qsDesc}`);
    }
    lines.push(
      `    dirtyRects(guardian=${fp.dirtyCounts.guardian}, world=${fp.dirtyCounts.world}, webOverlay=${fp.dirtyCounts.webOverlay})  drift(session=${fp.driftCounts.sessionDrift}, rawNotif=${fp.driftCounts.rawNotificationDrift}, debounce=${fp.driftCounts.inDeactivateDebounce})  recovery(cover=${fp.recoveryCounts.recoveryCover}, waiting=${fp.recoveryCounts.recoveryWaiting})`
    );
    if (fp.passiveTimerDiagnostics?.available) {
      const ptDiag = fp.passiveTimerDiagnostics;
      const dem = ptDiag.recoveryDemandCounts;
      lines.push(
        `    passive timers: coverAgeMax=${formatNum(ptDiag.recoveryCoverAgeMs.max, 1, 'ms')}  compTickAgeMax=${formatNum(ptDiag.lastCompositorTickAgeMs.max, 1, 'ms')}  transTickAgeMax=${formatNum(ptDiag.lastTransitionTimerTickAgeMs.max, 1, 'ms')}  cover(demand=${dem?.coverWithDemandEvents ?? 'n/a'}, waiting=${dem?.coverWithDemandWaitingEvents ?? 'n/a'}, noDemand=${dem?.coverWithoutDemandEvents ?? 'n/a'})  transActive=${ptDiag.transitionActiveEvents ?? 'n/a'}  transPhases=${JSON.stringify(ptDiag.transitionPhaseCounts)}`
      );
    }
    if (fp.staleEpisodes.length > 0) {
      lines.push(`    stale episodes (${fp.staleEpisodes.length}):`);
      for (const ep of fp.staleEpisodes) {
        lines.push(
          `      - t=[${formatNum(ep.startTMs, 1)}..${formatNum(ep.endTMs, 1)}] wall=${formatNum(ep.wallMs, 1, 'ms')} maxAge=${formatNum(ep.maxUiTickAgeMs, 0, 'ms')} fg=${ep.sessionForegroundOwnership} closed=${ep.closed}`
        );
      }
    }
  } else {
    const coverageNote =
      ig.truncated || ig.packagerTailGapCount > 0 || !ig.hasSessionEnd || !ig.hasLossCounters ||
      ig.totalDrops || ig.writeSeqGaps || ig.invalidWriteSeq || ig.invalidEnvelopes || ig.malformedLines || ig.boundaryErrors
        ? ' (note: log truncated/incomplete; absence does not prove stall-free run)'
        : '';
    lines.push(`  freeze_probe: 0 observed events${coverageNote}`);
  }

  const fr = st.flightRecorder;
  if (fr.dumpCount > 0) {
    lines.push(
      `  flight_recorder_dump: episodes=${fr.dumpCount}  suppressed=${fr.maxSuppressedCount}  overwritten=${fr.maxOverwrittenEntries}  triggers=${JSON.stringify(fr.triggersByType)}`
    );
    for (const ep of fr.episodes) {
      lines.push(
        `    - dump#${ep.dumpSeq ?? '?'} @ t=${formatNum(ep.tMs, 1, 'ms')} trigger=${ep.trigger} value=${formatNum(ep.triggerValueMs, 1, 'ms')} (thresh=${formatNum(ep.thresholdMs, 1, 'ms')}) entries=${ep.entryCount} span=${formatNum(ep.actualSpanSec, 2, 's')}/${formatNum(ep.requestedWindowSec, 1, 's')} kinds=${JSON.stringify(ep.kindCounts)}`
      );
    }
  } else {
    lines.push('  flight_recorder_dump: 0 episodes');
  }

  return lines.join('\n');
}
