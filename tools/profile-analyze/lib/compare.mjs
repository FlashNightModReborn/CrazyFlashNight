// Paired A/B comparator specifically built for Issue #609 T1 / T2 / T5 validation and delta analysis.
// Enforces B02 (strict required controls & sample coverage), B03 (normalized runId & dev-settings binding),
// H02 (QPC alignment rejection propagation), H03 (nullable missing measurements), H07 (PII-scrubbed labels),
// M04 (compositor population honesty), M08 (projector final stats completeness), and M15 (profiling controls).

import {
  formatNum,
  formatPctDelta,
  formatSigned,
  isFiniteNumber,
  normalizeRunId,
  round,
  sanitizeSourceLabel
} from './stats.mjs';
import { validateFrameSources, readPacingFields, formatPacing } from './frame-source.mjs';

function makeDelta(a, b, digits = 2) {
  const aVal = isFiniteNumber(a) ? round(a, digits) : null;
  const bVal = isFiniteNumber(b) ? round(b, digits) : null;
  const diff = aVal !== null && bVal !== null ? round(bVal - aVal, digits) : null;
  const pct =
    aVal !== null && bVal !== null && aVal !== 0
      ? round(((bVal - aVal) / Math.abs(aVal)) * 100, 1)
      : aVal === 0 && bVal === 0
        ? 0
        : null;
  return { a: aVal, b: bVal, delta: diff, pct };
}

function isRecognizedImageDecodingPair(imageDecoding, imagesAtUse) {
  return (
    (imageDecoding === 'load' && imagesAtUse === false) ||
    (imageDecoding === 'first-use' && imagesAtUse === true)
  );
}

function checkArmValidity(summary, label, issues, warnings) {
  const h = summary.header;
  for (const warning of h.frameSource.warnings) warnings.push(`${label}: ${warning}`);
  const ig = h.integrity;
  const align = h.timeline.alignment;

  // B03: Require valid normalized 32-hex Core runId and no Core start/header conflict.
  if (ig.coreRunIdConflict) {
    issues.push(`${label}: Core runId conflict between session_start and session_header`);
  }
  const normRunId = normalizeRunId(h.runId);
  if (!normRunId) {
    issues.push(`${label}: missing or invalid 32-hex Core runId`);
  }
  if (!ig.hasSessionStart) {
    issues.push(`${label}: missing session_start`);
  }
  // B02: Require session_header so controlled environment invariants can be proven.
  if (!ig.hasSessionHeader) {
    issues.push(`${label}: missing session_header (cannot verify runtime/route/build controls)`);
  }
  if (!ig.hasSessionEnd) {
    issues.push(`${label}: missing session_end (partial session)`);
  } else if (!ig.hasLossCounters) {
    issues.push(`${label}: session_end missing valid loss counters`);
  }
  if (ig.malformedLines || ig.invalidEnvelopes || ig.boundaryErrors) {
    issues.push(`${label}: broken session (malformed=${ig.malformedLines}, invalidEnvelopes=${ig.invalidEnvelopes}, boundaryErrors=${ig.boundaryErrors})`);
  }
  if (ig.writeSeqGaps || ig.invalidWriteSeq) {
    issues.push(`${label}: writeSeq gaps=${ig.writeSeqGaps}, missing/invalid/duplicate/out-of-order=${ig.invalidWriteSeq}`);
  }
  if (summary.pacing.render.invalidReadySamples) {
    issues.push(`${label}: invalid frame counts or times in ${summary.pacing.render.invalidReadySamples} ready samples`);
  }
  // B02: Require actual gate=ready gameplay samples before declaring a valid comparison.
  if (summary.pacing.render.readySamples === 0) {
    issues.push(`${label}: zero gate=ready render_sample events (no comparable gameplay window)`);
  }

  if (ig.packagerTailGapCount > 0) {
    issues.push(`${label}: partial session, tail-truncated (${ig.packagerTailGapBytes} B omitted)`);
  }
  if (ig.truncated || ig.droppedAfterCap > 0) {
    issues.push(`${label}: perf-session hit file cap (${ig.droppedAfterCap} dropped after cap)`);
  }
  if (ig.totalDrops > 0) {
    issues.push(`${label}: perf writer dropped ${ig.totalDrops} event(s)`);
  }
  const tree = summary.resources.processTree;
  const coverage = tree.integrity;
  if (coverage?.systemTreeConflictSamples) {
    issues.push(`${label}: Windows system subtree in ${coverage.systemTreeConflictSamples}/${tree.samples} process samples (possible PID reuse)`);
  }
  if (coverage?.incompleteSnapshotSamples || coverage?.invalidCoverageSamples) {
    issues.push(`${label}: incomplete process snapshots=${coverage.incompleteSnapshotSamples}, malformed tree coverage=${coverage.invalidCoverageSamples}`);
  }
  if (coverage?.prunedUnverified) {
    warnings.push(`${label}: process tree coverage uncertain (${coverage.prunedUnverified} unverified branches pruned)`);
  }
  if (tree.webview2Lineage?.conservation.exact === false) {
    warnings.push(`${label}: W3-1 WebView2 ownership conservation check failed`);
  }

  if (align.attached) {
    // B03: Require affirmative runId correlation (not merely !== false).
    if (align.runIdMatch !== true) {
      issues.push(`${label}: projector runId correlation failed or unverified (status=${align.status})`);
    }
    if (align.projectorRunIdConflict) {
      issues.push(`${label}: projector log has contradictory runIds across receipts`);
    }
    // H02: Propagate rejected QPC domain conflicts into comparison validity.
    if (align.status === 'rejected_qpc_mismatch' || align.status === 'rejected_runid_mismatch') {
      issues.push(`${label}: projector timeline alignment rejected (${align.status})`);
    } else if (!align.anchorPresent) {
      warnings.push(`${label}: projector log missing profile-anchor (UTC fallback)`);
    } else if (!align.qpcAligned) {
      warnings.push(`${label}: projector timeline degraded (${align.status})`);
    }
    if (align.clockDriftMs !== null && Math.abs(align.clockDriftMs) > 500) {
      warnings.push(`${label}: projector clock drift ${align.clockDriftMs}ms (>500ms)`);
    }

    // B03: Strict dev-settings receipt validation.
    if (!h.devSettings.present) {
      issues.push(`${label}: missing dev-settings receipt in projector log`);
    } else {
      const ds = h.devSettings;
      if (ds.hasConflict) {
        issues.push(
          `${label}: contradictory dev-settings receipts (${ds.count} receipts, conflict on: ${ds.conflictFields.join(', ')})`
        );
      }
      if (!isRecognizedImageDecodingPair(ds.imageDecoding, ds.imagesAtUse)) {
        issues.push(
          `${label}: invalid or unrecognized dev-settings imageDecoding/imagesAtUse (${ds.imageDecoding}/${ds.imagesAtUse})`
        );
      }
    }

    // M08: Projector integrity & completeness.
    if (ig.projector?.packagerTailGapCount > 0) {
      issues.push(`${label}: projector tail-truncated (packager_tail_gap count=${ig.projector.packagerTailGapCount}, omittedBytes=${ig.projector.packagerTailGapBytes ?? 'unknown'})`);
    } else if (ig.projector?.completenessStatus === 'incomplete') {
      issues.push(`${label}: projector log incomplete or reported receipt loss`);
    } else if (ig.projector?.completenessStatus === 'unknown_no_final_stats') {
      issues.push(`${label}: projector log missing final dev_projector_log_stats (completeness unknown)`);
    }
    if (ig.projector?.malformedJsonLines || ig.projector?.closingDrops || ig.projector?.phaseProfileSeqOutOfOrder) {
      issues.push(`${label}: malformed, dropped or out-of-order projector events`);
    }
    if ((ig.projector?.telemetryDrops ?? 0) > 0 || (ig.projector?.byteDrops ?? 0) > 0) {
      issues.push(
        `${label}: projector dropped telemetry (telemetryDrops=${ig.projector.telemetryDrops}, byteDrops=${ig.projector.byteDrops})`
      );
    }
    if (ig.projector?.oversizedEvents > 0) {
      issues.push(`${label}: projector reported ${ig.projector.oversizedEvents} oversized event(s)`);
    }
    if (ig.projector?.phaseProfileSeqGaps > 0 || ig.projector?.phaseProfileDroppedRows > 0) {
      issues.push(
        `${label}: phase-profile gaps=${ig.projector.phaseProfileSeqGaps} droppedRows=${ig.projector.phaseProfileDroppedRows}`
      );
    }
    if (summary.resources.projectorBitmaps?.finalBitmapProbe !== true) {
      warnings.push(`${label}: final bitmap probe unavailable; decode counts may omit the last probe interval`);
    }
    const ps = summary.lifecycle.teardown.projectorShutdown;
    if (ps && (!ps.ackPresent || ps.clean !== true || ps.exitCode !== 0 || ps.visualHudFault === true)) {
      warnings.push(
        `${label}: projector shutdown unclean (ack=${ps.ackPresent}, clean=${ps.clean}, exitCode=${ps.exitCode}, visualHudFault=${ps.visualHudFault})`
      );
    }
  } else {
    const isSwf2es =
      (h.backendMode && /swf2es|dev/i.test(h.backendMode)) ||
      (h.flashPlayerLeaf && /swf2es/i.test(h.flashPlayerLeaf));
    if (isSwf2es) {
      issues.push(`${label}: swf2es session has no correlated projector log / dev-settings receipt`);
    } else if (h.backendMode !== 'fp20') {
      warnings.push(`${label}: no projector log attached`);
    }
  }
}

/**
 * Compare two summarized sessions (Arm A vs Arm B) with strict #609 T1/T2/T5 validation.
 */
export function buildComparison(armA, armB, { frameSource = false } = {}) {
  if (typeof frameSource !== 'boolean') throw new TypeError('frameSource must be boolean');
  const issues = [];
  const warnings = [];

  checkArmValidity(armA, 'Arm A', issues, warnings);
  checkArmValidity(armB, 'Arm B', issues, warnings);

  const hA = armA.header;
  const hB = armB.header;
  const sourceComparison = validateFrameSources(armA, armB, frameSource, issues);

  // B03: Case-insensitive normalized self-comparison guard.
  const runIdA = normalizeRunId(hA.runId);
  const runIdB = normalizeRunId(hB.runId);
  if (runIdA && runIdB && runIdA === runIdB) {
    issues.push(`identical runId (${runIdA}): comparing the same session against itself`);
  }

  // B02: Mandatory #609 controlled environment invariants MUST be present (non-null) AND equal!
  const requiredControls = [
    ['buildIdentity', hA.buildIdentity, hB.buildIdentity],
    ['payloadClosureHash', hA.payloadClosureHash, hB.payloadClosureHash],
    ['runtimeMode', hA.runtimeMode, hB.runtimeMode],
    ['backendMode', hA.backendMode, hB.backendMode],
    ...(!frameSource ? [['compositorRoute', hA.compositorRoute, hB.compositorRoute]] : []),
    ['webViewVersion', hA.webViewVersion, hB.webViewVersion],
    ['gpuPreferenceMode', hA.gpuPreferenceMode, hB.gpuPreferenceMode],
    ['flashPlayerLeaf', hA.flashPlayerLeaf, hB.flashPlayerLeaf],
    ['flashPlayerIs64Bit', hA.flashPlayerIs64Bit, hB.flashPlayerIs64Bit]
  ];

  const environmentMismatches = [];
  for (const [field, vA, vB] of requiredControls) {
    if (vA === null || vB === null) {
      environmentMismatches.push({ field, armA: vA, armB: vB, reason: 'missing' });
      issues.push(`missing required environment control ${field}: A=${vA} vs B=${vB}`);
    } else if (vA !== vB) {
      environmentMismatches.push({ field, armA: vA, armB: vB, reason: 'mismatch' });
      issues.push(`environment mismatch on ${field}: A=${vA} vs B=${vB}`);
    }
  }

  // Optional / additional controls (coreSha256 + M15 profiling switches): reject mismatches or half-missing.
  const additionalControls = [
    ['coreSha256', hA.coreSha256, hB.coreSha256],
    ['panelTimingEnabled', hA.panelTimingEnabled, hB.panelTimingEnabled],
    ['hudProfileRequested', hA.hudProfileRequested, hB.hudProfileRequested],
    ['profileDeepRequested', hA.profileDeepRequested, hB.profileDeepRequested],
    ['triggerEnabled', hA.triggerEnabled, hB.triggerEnabled]
  ];
  for (const [field, vA, vB] of additionalControls) {
    if (vA !== vB) {
      environmentMismatches.push({ field, armA: vA, armB: vB, reason: 'mismatch' });
      issues.push(`control mismatch on ${field}: A=${vA} vs B=${vB}`);
    }
  }

  // On DirectVisual, directVisualCombatFxSuppressed must be explicitly known on both arms.
  if (hA.compositorRoute === 'visual_only' || hB.compositorRoute === 'visual_only') {
    if (hA.directVisualCombatFxSuppressed === null || hB.directVisualCombatFxSuppressed === null) {
      issues.push(
        `missing directVisualCombatFxSuppressed on visual_only route: A=${hA.directVisualCombatFxSuppressed} vs B=${hB.directVisualCombatFxSuppressed}`
      );
    }
  }

  // Projector dev-settings cross-arm checks.
  const dsA = hA.devSettings;
  const dsB = hB.devSettings;
  let experimentKind = 'UNCLASSIFIED';
  const imageDecodingPair = {
    armA: dsA.imageDecoding,
    armB: dsB.imageDecoding,
    imagesAtUseA: dsA.imagesAtUse,
    imagesAtUseB: dsB.imagesAtUse,
    differs: dsA.present && dsB.present ? dsA.imageDecoding !== dsB.imageDecoding : null
  };

  if (dsA.present && dsB.present) {
    for (const key of ['drawer', 'autoDrawerReady', 'visual', 'phaseProfile', 'deProfile', 'skipUnchanged']) {
      if (dsA[key] === null || dsB[key] === null) {
        issues.push(`missing dev-settings control ${key}: A=${dsA[key]} vs B=${dsB[key]}`);
      } else if (dsA[key] !== dsB[key]) {
        issues.push(`dev-settings mismatch on ${key}: A=${dsA[key]} vs B=${dsB[key]}`);
      }
    }
    if (frameSource) {
      experimentKind = 'SWF2ES_FRAME_SOURCE';
    } else if (dsA.imageDecoding !== dsB.imageDecoding) {
      experimentKind =
        dsA.imageDecoding === 'load' && dsB.imageDecoding === 'first-use'
          ? 'T2_IMAGE_DECODING_LOAD_VS_FIRST_USE'
          : 'T2_IMAGE_DECODING_DIFF';
    } else if (
      hA.directVisualCombatFxSuppressed !== null &&
      hB.directVisualCombatFxSuppressed !== null &&
      hA.directVisualCombatFxSuppressed !== hB.directVisualCombatFxSuppressed
    ) {
      experimentKind = 'T3_DIRECT_VISUAL_COMBAT_FX';
    } else {
      experimentKind = 'SAME_CONFIG_BASELINE';
      warnings.push(
        `imageDecoding is identical on both arms (${dsA.imageDecoding ?? 'n/a'}); valid only as A/A baseline noise check, not T2 A/B`
      );
    }
  } else if (
    hA.directVisualCombatFxSuppressed !== null &&
    hB.directVisualCombatFxSuppressed !== null &&
    hA.directVisualCombatFxSuppressed !== hB.directVisualCombatFxSuppressed
  ) {
    experimentKind = 'T3_DIRECT_VISUAL_COMBAT_FX';
  }

  // Flag confounded two-variable change (both imageDecoding and directVisualCombatFxSuppressed changed).
  if (
    imageDecodingPair.differs === true &&
    hA.directVisualCombatFxSuppressed !== null &&
    hB.directVisualCombatFxSuppressed !== null &&
    hA.directVisualCombatFxSuppressed !== hB.directVisualCombatFxSuppressed
  ) {
    issues.push(
      `confounded A/B: both imageDecoding and directVisualCombatFxSuppressed differ (A=${hA.directVisualCombatFxSuppressed}, B=${hB.directVisualCombatFxSuppressed})`
    );
  }

  // Resolution / quality window drift warnings.
  // Only the explicitly selected frame-source test compares post-prewarm
  // dimensions. Preserve all loaded samples for the original T2/T3 checks.
  const projectorWindow = arm => frameSource
    ? { buffers: arm.header.frameSource.projectorBuffers, qualityAndSamples: arm.header.frameSource.qualityAndSamples }
    : arm.pacing.projectorPhaseProfile;
  const ppA = projectorWindow(armA);
  const ppB = projectorWindow(armB);
  const timelineA = armA.pacing.render.resolutionTimeline;
  const timelineB = armB.pacing.render.resolutionTimeline;
  if (timelineA.length > 1 || timelineB.length > 1 || ppA?.buffers.length > 1 || ppB?.buffers.length > 1) {
    warnings.push('dynamic resolution: identical resolution sets do not prove matched time windows');
  }
  if (timelineA[0]?.size !== timelineB[0]?.size) {
    warnings.push('initial presented source resolutions differ or one receipt is missing');
  }
  if (ppA && ppB) {
    if (JSON.stringify(ppA.buffers) !== JSON.stringify(ppB.buffers)) {
      warnings.push(
        `buffer resolutions differ across arms: A=${JSON.stringify(ppA.buffers)} vs B=${JSON.stringify(ppB.buffers)}`
      );
    }
    if (JSON.stringify(ppA.qualityAndSamples) !== JSON.stringify(ppB.qualityAndSamples)) {
      warnings.push(
        `quality/samples differ across arms: A=${JSON.stringify(ppA.qualityAndSamples)} vs B=${JSON.stringify(ppB.qualityAndSamples)}`
      );
    }
  }

  const scenesA = armA.pacing.render.byScene;
  const scenesB = armB.pacing.render.byScene;
  if (scenesA.length !== scenesB.length || scenesA.some((s, i) => s.scene !== scenesB[i]?.scene)) {
    warnings.push('ready scene sequences differ; compare matching gameplay windows');
  }
  // Report scene-local durations and setting changes separately. Scene numbers
  // are session-local generations, not stable map or wave identities.
  for (const [name, scenes] of [['A', scenesA], ['B', scenesB]]) {
    if (scenes.some(s => Object.keys(s.tierDurationMs).length > 1)) {
      warnings.push(`Arm ${name}: render tier changed within a ready scene`);
    }
  }
  for (let i = 0; i < Math.min(scenesA.length, scenesB.length); i++) {
    const a = scenesA[i], b = scenesB[i];
    if (a.scene !== b.scene) continue;
    if (Object.keys(a.tierDurationMs).join(',') !== Object.keys(b.tierDurationMs).join(',')) {
      warnings.push(`scene=${a.scene}: render tiers differ across arms`);
    }
    if (Math.abs(a.durationMs - b.durationMs) > Math.max(1000, .1 * Math.min(a.durationMs, b.durationMs))) {
      warnings.push(`scene=${a.scene}: ready duration differs (A=${a.durationMs}ms, B=${b.durationMs}ms); cumulative counts are not rates`);
    }
  }
  const availA = armA.resources.system.availPhysMiB;
  const availB = armB.resources.system.availPhysMiB;
  if ([availA.start, availA.min, availB.start, availB.min].every(isFiniteNumber)) {
    const startDelta = availB.start - availA.start;
    const minDelta = availB.min - availA.min;
    if (startDelta * minDelta > 0 && Math.abs(startDelta) >= Math.abs(minDelta)) {
      warnings.push('initial system free-memory difference already covers the observed minimum difference; compare process tree private bytes');
    }
  }

  // Compositor population & worldGapAvailable symmetry checks (M04).
  const compA = armA.pacing.compositor;
  const compB = armB.pacing.compositor;
  if (compA.population !== compB.population) {
    warnings.push(`compositor sample population differs: A=${compA.population} vs B=${compB.population}`);
  }
  const wgA = compA.worldGap;
  const wgB = compB.worldGap;
  if (wgA.worldGapAvailable !== wgB.worldGapAvailable) {
    warnings.push(`worldGapAvailable differs: A=${wgA.worldGapAvailable} vs B=${wgB.worldGapAvailable}`);
  }

  const verdict = issues.length > 0 ? 'INVALID' : warnings.length > 0 ? 'WARN' : 'VALID';

  const rA = armA.resources;
  const rB = armB.resources;
  const pA = armA.pacing;
  const pB = armB.pacing;

  const deltas = {
    memory: {
      totalPrivatePeakMiB: makeDelta(rA.processTree.totals.privateMiB.peak, rB.processTree.totals.privateMiB.peak),
      totalPrivateEndMiB: makeDelta(rA.processTree.totals.privateMiB.end, rB.processTree.totals.privateMiB.end),
      totalPrivateSlopeMiBPerMin: makeDelta(
        rA.processTree.totals.privateMiB.slopePerMin,
        rB.processTree.totals.privateMiB.slopePerMin,
        3
      ),
      corePrivatePeakMiB: makeDelta(
        rA.processTree.byRole.core?.privateMiB.peak,
        rB.processTree.byRole.core?.privateMiB.peak
      ),
      playerPrivatePeakMiB: makeDelta(
        rA.processTree.byRole.player?.privateMiB.peak,
        rB.processTree.byRole.player?.privateMiB.peak
      ),
      webview2PrivatePeakMiB: makeDelta(
        rA.processTree.byRole.webview2?.privateMiB.peak,
        rB.processTree.byRole.webview2?.privateMiB.peak
      ),
      webview2SimultaneousPrivatePeakMiB: makeDelta(
        rA.processTree.webview2Lineage?.simultaneousWebView2PrivateMiB?.peak,
        rB.processTree.webview2Lineage?.simultaneousWebView2PrivateMiB?.peak
      ),
      webview2CorePrivatePeakMiB: makeDelta(
        rA.processTree.webview2Lineage?.core?.privateMiB.peak,
        rB.processTree.webview2Lineage?.core?.privateMiB.peak
      ),
      webview2PlayerPrivatePeakMiB: makeDelta(
        rA.processTree.webview2Lineage?.player?.privateMiB.peak,
        rB.processTree.webview2Lineage?.player?.privateMiB.peak
      ),
      webview2UnknownPrivatePeakMiB: makeDelta(
        rA.processTree.webview2Lineage?.unknown?.privateMiB.peak,
        rB.processTree.webview2Lineage?.unknown?.privateMiB.peak
      ),
      systemAvailPhysStartMiB: makeDelta(availA.start, availB.start, 1),
      systemAvailPhysMinMiB: makeDelta(rA.system.availPhysMiB.min, rB.system.availPhysMiB.min, 1),
      systemCommitPeakMiB: makeDelta(rA.system.commitTotalMiB.peak, rB.system.commitTotalMiB.peak, 1),
      projectorDecodedBitmapPeakMiB: makeDelta(
        rA.projectorBitmaps?.decodedBitmapMiB.peak,
        rB.projectorBitmaps?.decodedBitmapMiB.peak
      )
    },
    pacing: {
      compositorPopulationA: compA.population,
      compositorPopulationB: compB.population,
      readyWeightedFps: makeDelta(pA.render.overall.weightedFps, pB.render.overall.weightedFps),
      headWeightedFps: makeDelta(pA.render.head.weightedFps, pB.render.head.weightedFps),
      tailWeightedFps: makeDelta(pA.render.tail.weightedFps, pB.render.tail.weightedFps),
      maxFrameP50Ms: makeDelta(pA.render.overall.maxFrameMs.p50, pB.render.overall.maxFrameMs.p50),
      maxFrameP95Ms: makeDelta(pA.render.overall.maxFrameMs.p95, pB.render.overall.maxFrameMs.p95),
      maxFrameP99Ms: makeDelta(pA.render.overall.maxFrameMs.p99, pB.render.overall.maxFrameMs.p99),
      maxFrameMaxMs: makeDelta(pA.render.overall.maxFrameMs.max, pB.render.overall.maxFrameMs.max),
      over67Samples: makeDelta(pA.render.overall.over67Samples, pB.render.overall.over67Samples, 0),
      over100Samples: makeDelta(pA.render.overall.over100Samples, pB.render.overall.over100Samples, 0),
      longFramesTotal: makeDelta(pA.render.overall.longFramesTotal, pB.render.overall.longFramesTotal, 0),
      longestNoNewWorldMaxMs: makeDelta(wgA.longestNoNewWorldMs?.max, wgB.longestNoNewWorldMs?.max),
      longestNoNewWorldP95Ms: makeDelta(wgA.longestNoNewWorldMs?.p95, wgB.longestNoNewWorldMs?.p95),
      sessionLongestNoNewWorldMs: makeDelta(
        wgA.sessionLongestNoNewWorldMs,
        wgB.sessionLongestNoNewWorldMs
      ),
      noNewWorldOver67: makeDelta(wgA.noNewWorldOver67, wgB.noNewWorldOver67, 0),
      noNewWorldOver100: makeDelta(wgA.noNewWorldOver100, wgB.noNewWorldOver100, 0),
      noNewWorldOver250: makeDelta(wgA.noNewWorldOver250, wgB.noNewWorldOver250, 0),
      excess67MsTotal: makeDelta(wgA.excess67MsTotal, wgB.excess67MsTotal)
    },
    firstUseDecode: {
      decodes: makeDelta(
        rA.projectorBitmaps?.firstUseDecode?.decodes,
        rB.projectorBitmaps?.firstUseDecode?.decodes,
        0
      ),
      totalMs: makeDelta(
        rA.projectorBitmaps?.firstUseDecode?.totalMs,
        rB.projectorBitmaps?.firstUseDecode?.totalMs
      ),
      maxMs: makeDelta(
        rA.projectorBitmaps?.firstUseDecode?.maxMs,
        rB.projectorBitmaps?.firstUseDecode?.maxMs
      ),
      over33: makeDelta(
        rA.projectorBitmaps?.firstUseDecode?.over33,
        rB.projectorBitmaps?.firstUseDecode?.over33,
        0
      ),
      over100: makeDelta(
        rA.projectorBitmaps?.firstUseDecode?.over100,
        rB.projectorBitmaps?.firstUseDecode?.over100,
        0
      ),
      errors: makeDelta(
        rA.projectorBitmaps?.firstUseDecode?.errors,
        rB.projectorBitmaps?.firstUseDecode?.errors,
        0
      ),
      lateDecodedObserved: makeDelta(
        rA.projectorBitmaps?.lateDecodeDisambiguation?.lateDecodedObserved,
        rB.projectorBitmaps?.lateDecodeDisambiguation?.lateDecodedObserved,
        0
      ),
      lateDecodeHookedCalls: makeDelta(
        rA.projectorBitmaps?.lateDecodeDisambiguation?.lateDecodeHookedCalls,
        rB.projectorBitmaps?.lateDecodeDisambiguation?.lateDecodeHookedCalls,
        0
      ),
      lateDecodedBeforeHook: makeDelta(
        rA.projectorBitmaps?.lateDecodeDisambiguation?.lateDecodedBeforeHook,
        rB.projectorBitmaps?.lateDecodeDisambiguation?.lateDecodedBeforeHook,
        0
      ),
      lateDecodedUnwrappedDelta: makeDelta(
        rA.projectorBitmaps?.lateDecodeDisambiguation?.lateDecodedUnwrappedDelta,
        rB.projectorBitmaps?.lateDecodeDisambiguation?.lateDecodedUnwrappedDelta,
        0
      )
    },
    storage: {
      writeMaxMs: makeDelta(rA.devStorage?.writes.elapsedMs.max, rB.devStorage?.writes.elapsedMs.max),
      writeOver33: makeDelta(rA.devStorage?.writes.over33, rB.devStorage?.writes.over33, 0),
      slowReadCount: makeDelta(rA.devStorage?.slowReads.count, rB.devStorage?.slowReads.count, 0),
      slowReadMaxMs: makeDelta(
        rA.devStorage?.slowReads.elapsedMs.max,
        rB.devStorage?.slowReads.elapsedMs.max
      ),
      readErrorCount: makeDelta(rA.devStorage?.readErrors.count, rB.devStorage?.readErrors.count, 0)
    },
    stalls: {
      freezeProbeEvents: makeDelta(
        armA.stalls.freezeProbe.totalEvents,
        armB.stalls.freezeProbe.totalEvents,
        0
      ),
      flightRecorderDumps: makeDelta(
        armA.stalls.flightRecorder.dumpCount,
        armB.stalls.flightRecorder.dumpCount,
        0
      )
    }
  };

  return {
    verdict,
    valid: issues.length === 0,
    strictValid: verdict === 'VALID',
    experimentKind,
    frameSourceComparison: sourceComparison,
    issues: [...new Set(issues)],
    warnings: [...new Set(warnings)],
    environmentMismatches,
    imageDecodingPair,
    armA: {
      runId: runIdA,
      source: sanitizeSourceLabel(hA.source),
      projectorSource: sanitizeSourceLabel(hA.projectorSource),
      compositorRoute: hA.compositorRoute,
      gpuRoot: hA.gpuRoot,
      ...readPacingFields(hA),
      frameSource: hA.frameSource,
      imageDecoding: dsA.imageDecoding,
      imagesAtUse: dsA.imagesAtUse,
      directVisualCombatFxSuppressed: hA.directVisualCombatFxSuppressed,
      processTreeIntegrity: rA.processTree.integrity,
      readyByScene: scenesA,
      resolutionTimeline: timelineA,
      durationSec: hA.timeline.durationSec
    },
    armB: {
      runId: runIdB,
      source: sanitizeSourceLabel(hB.source),
      projectorSource: sanitizeSourceLabel(hB.projectorSource),
      compositorRoute: hB.compositorRoute,
      gpuRoot: hB.gpuRoot,
      ...readPacingFields(hB),
      frameSource: hB.frameSource,
      imageDecoding: dsB.imageDecoding,
      imagesAtUse: dsB.imagesAtUse,
      directVisualCombatFxSuppressed: hB.directVisualCombatFxSuppressed,
      processTreeIntegrity: rB.processTree.integrity,
      readyByScene: scenesB,
      resolutionTimeline: timelineB,
      durationSec: hB.timeline.durationSec
    },
    deltas
  };
}

export function formatComparisonText(cmp) {
  const lines = [];
  lines.push('========================================================================');
  lines.push(`A/B COMPARISON REPORT  [verdict=${cmp.verdict} | kind=${cmp.experimentKind}]`);
  for (const [label, arm] of [['A', cmp.armA], ['B', cmp.armB]]) {
    if (arm.gpuRoot != null || arm.rootPace !== undefined) lines.push('  Arm ' + label + ' controls: ' + formatPacing(arm));
  }
  if (cmp.frameSourceComparison) {
    const changed = cmp.frameSourceComparison.changedControls;
    if (changed.length) lines.push('  Changed pacing controls: ' + changed.join(', '));
    lines.push(`  Scope: ${cmp.frameSourceComparison.scope} (A gpuRoot=${cmp.armA.gpuRoot}, B gpuRoot=${cmp.armB.gpuRoot})`);
    for (const arm of [cmp.armA, cmp.armB]) {
      lines.push(`  ${arm.compositorRoute}: peakCounters=${JSON.stringify(arm.frameSource.peakCounters)}`);
    }
  }
  lines.push('========================================================================');
  lines.push(
    `  Arm A: runId=${cmp.armA.runId ?? 'n/a'}  route=${cmp.armA.compositorRoute ?? 'n/a'}  imageDecoding=${cmp.armA.imageDecoding ?? 'n/a'}(atUse=${cmp.armA.imagesAtUse ?? 'n/a'})  dur=${formatNum(cmp.armA.durationSec, 1, 's')}`
  );
  lines.push(
    `  Arm B: runId=${cmp.armB.runId ?? 'n/a'}  route=${cmp.armB.compositorRoute ?? 'n/a'}  imageDecoding=${cmp.armB.imageDecoding ?? 'n/a'}(atUse=${cmp.armB.imagesAtUse ?? 'n/a'})  dur=${formatNum(cmp.armB.durationSec, 1, 's')}`
  );

  if (cmp.issues.length > 0) {
    lines.push('  [INVALID / MISMATCH ISSUES]');
    for (const iss of cmp.issues) lines.push(`    ! ${iss}`);
  }
  if (cmp.warnings.length > 0) {
    lines.push('  [WARNINGS]');
    for (const w of cmp.warnings) lines.push(`    * ${w}`);
  }

  const fmtRow = (label, d, digits = 2, unit = '') =>
    `  ${label.padEnd(32)} A=${formatNum(d.a, digits, unit).padStart(11)}  B=${formatNum(d.b, digits, unit).padStart(11)}  delta=${formatSigned(d.delta, digits, unit).padStart(11)} (${formatPctDelta(d.a, d.b)})`;

  lines.push('');
  lines.push('--- Memory & Bitmaps ---');
  lines.push(fmtRow('Total Tree Private Peak', cmp.deltas.memory.totalPrivatePeakMiB, 2, ' MiB'));
  lines.push(fmtRow('Total Tree Private End', cmp.deltas.memory.totalPrivateEndMiB, 2, ' MiB'));
  lines.push(fmtRow('Total Tree Private Slope', cmp.deltas.memory.totalPrivateSlopeMiBPerMin, 3, ' M/m'));
  lines.push(fmtRow('Player Private Peak', cmp.deltas.memory.playerPrivatePeakMiB, 2, ' MiB'));
  lines.push(fmtRow('WebView2 Private Peak', cmp.deltas.memory.webview2PrivatePeakMiB, 2, ' MiB'));
  // G3-08: Include simultaneous & unknown owner deltas in visibility check and text output.
  if (
    cmp.deltas.memory.webview2SimultaneousPrivatePeakMiB.a !== null ||
    cmp.deltas.memory.webview2SimultaneousPrivatePeakMiB.b !== null ||
    cmp.deltas.memory.webview2CorePrivatePeakMiB.a !== null ||
    cmp.deltas.memory.webview2CorePrivatePeakMiB.b !== null ||
    cmp.deltas.memory.webview2PlayerPrivatePeakMiB.a !== null ||
    cmp.deltas.memory.webview2PlayerPrivatePeakMiB.b !== null ||
    cmp.deltas.memory.webview2UnknownPrivatePeakMiB.a !== null ||
    cmp.deltas.memory.webview2UnknownPrivatePeakMiB.b !== null
  ) {
    lines.push(
      fmtRow('  WebView2 Simultaneous Peak', cmp.deltas.memory.webview2SimultaneousPrivatePeakMiB, 2, ' MiB')
    );
    lines.push(fmtRow('  WebView2 Core Priv Peak', cmp.deltas.memory.webview2CorePrivatePeakMiB, 2, ' MiB'));
    lines.push(fmtRow('  WebView2 Player Priv Peak', cmp.deltas.memory.webview2PlayerPrivatePeakMiB, 2, ' MiB'));
    lines.push(fmtRow('  WebView2 Unknown Priv Peak', cmp.deltas.memory.webview2UnknownPrivatePeakMiB, 2, ' MiB'));
  }
  lines.push(fmtRow('System AvailPhys Start', cmp.deltas.memory.systemAvailPhysStartMiB, 1, ' MiB'));
  lines.push(fmtRow('System AvailPhys Min', cmp.deltas.memory.systemAvailPhysMinMiB, 1, ' MiB'));
  lines.push(fmtRow('System Commit Peak', cmp.deltas.memory.systemCommitPeakMiB, 1, ' MiB'));
  lines.push(fmtRow('Projector Decoded Bitmap Peak', cmp.deltas.memory.projectorDecodedBitmapPeakMiB, 2, ' MiB'));

  lines.push('');
  lines.push('--- Render Pacing (strict gate=ready) ---');
  lines.push('  Scene numbers are session-local. Verify map, wave and save independently.');
  for (const [label, arm] of [['A', cmp.armA], ['B', cmp.armB]]) {
    if (arm.resolutionTimeline.length) {
      lines.push(`  ${label} presented: ${arm.resolutionTimeline.map(s => `${s.size}@${s.tMs}ms`).join(' -> ')}`);
    }
    for (const s of arm.readyByScene) {
      lines.push(`  ${label} scene=${s.scene ?? '?'}  n=${s.samples}  frames=${s.frames ?? '?'}  readyMs=${s.durationMs ?? '?'}  fps=${formatNum(s.weightedFps, 2)}  longFrames=${s.longFramesTotal}  tierMs=${JSON.stringify(s.tierDurationMs)}`);
    }
  }
  lines.push(fmtRow('Weighted FPS (overall)', cmp.deltas.pacing.readyWeightedFps, 2, ''));
  lines.push(fmtRow('Weighted FPS (tail 20%)', cmp.deltas.pacing.tailWeightedFps, 2, ''));
  lines.push(fmtRow('maxFrameMs P95', cmp.deltas.pacing.maxFrameP95Ms, 2, 'ms'));
  lines.push(fmtRow('maxFrameMs P99', cmp.deltas.pacing.maxFrameP99Ms, 2, 'ms'));
  lines.push(fmtRow('maxFrameMs Max', cmp.deltas.pacing.maxFrameMaxMs, 2, 'ms'));
  lines.push(fmtRow('Samples >= 67ms', cmp.deltas.pacing.over67Samples, 0, ''));
  lines.push(fmtRow('Samples >= 100ms', cmp.deltas.pacing.over100Samples, 0, ''));
  lines.push(fmtRow('AS2 longFrames (>100ms)', cmp.deltas.pacing.longFramesTotal, 0, ''));

  lines.push('');
  lines.push(
    `--- Compositor Pacing (pop: A=${cmp.deltas.pacing.compositorPopulationA}, B=${cmp.deltas.pacing.compositorPopulationB}) ---`
  );
  lines.push(fmtRow('longestNoNewWorldMs Max', cmp.deltas.pacing.longestNoNewWorldMaxMs, 2, 'ms'));
  lines.push(fmtRow('sessionLongestNoNewWorldMs', cmp.deltas.pacing.sessionLongestNoNewWorldMs, 2, 'ms'));
  lines.push(fmtRow('noNewWorldOver67', cmp.deltas.pacing.noNewWorldOver67, 0, ''));
  lines.push(fmtRow('noNewWorldOver100', cmp.deltas.pacing.noNewWorldOver100, 0, ''));
  lines.push('  excess67MsTotal is session cumulative, including non-combat intervals. Physical scanout is not measured.');
  lines.push(fmtRow('excess67MsTotal', cmp.deltas.pacing.excess67MsTotal, 2, 'ms'));

  lines.push('');
  lines.push('--- First-Use Decode & Storage & Stalls ---');
  lines.push(fmtRow('First-use Decodes', cmp.deltas.firstUseDecode.decodes, 0, ''));
  lines.push(fmtRow('First-use Decode Max', cmp.deltas.firstUseDecode.maxMs, 2, 'ms'));
  lines.push(fmtRow('First-use Spikes >33ms', cmp.deltas.firstUseDecode.over33, 0, ''));
  lines.push(fmtRow('First-use Spikes >100ms', cmp.deltas.firstUseDecode.over100, 0, ''));
  if (
    cmp.deltas.firstUseDecode.lateDecodedObserved.a !== null ||
    cmp.deltas.firstUseDecode.lateDecodedObserved.b !== null ||
    cmp.deltas.firstUseDecode.lateDecodeHookedCalls.a !== null ||
    cmp.deltas.firstUseDecode.lateDecodeHookedCalls.b !== null ||
    cmp.deltas.firstUseDecode.lateDecodedBeforeHook.a !== null ||
    cmp.deltas.firstUseDecode.lateDecodedBeforeHook.b !== null ||
    cmp.deltas.firstUseDecode.lateDecodedUnwrappedDelta.a !== null ||
    cmp.deltas.firstUseDecode.lateDecodedUnwrappedDelta.b !== null
  ) {
    lines.push(fmtRow('  Late Decoded Observed', cmp.deltas.firstUseDecode.lateDecodedObserved, 0, ''));
    lines.push(fmtRow('  Late Decode Hooked Calls', cmp.deltas.firstUseDecode.lateDecodeHookedCalls, 0, ''));
    lines.push(fmtRow('  Late Decoded Before Hook', cmp.deltas.firstUseDecode.lateDecodedBeforeHook, 0, ''));
    lines.push(fmtRow('  Late Decoded Unwrapped', cmp.deltas.firstUseDecode.lateDecodedUnwrappedDelta, 0, ''));
  }
  lines.push(fmtRow('DevStorage Write Max', cmp.deltas.storage.writeMaxMs, 2, 'ms'));
  lines.push(fmtRow('DevStorage Slow Reads (>=8ms)', cmp.deltas.storage.slowReadCount, 0, ''));
  lines.push(fmtRow('DevStorage Read Errors', cmp.deltas.storage.readErrorCount, 0, ''));
  lines.push(fmtRow('Freeze Probe Events', cmp.deltas.stalls.freezeProbeEvents, 0, ''));
  lines.push(fmtRow('Flight Recorder Dumps', cmp.deltas.stalls.flightRecorderDumps, 0, ''));

  return lines.join('\n');
}
