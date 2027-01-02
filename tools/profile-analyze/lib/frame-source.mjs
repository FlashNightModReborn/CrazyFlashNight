// Compare observations from the Core, projector and native compositor independently.
// A route name is never evidence of texture consumption or of zero WGC creation.
const unique = values => [...new Set(values)].sort();
const copyCounters = ['wgcSessionAttempts', 'wgcFrames', 'wgcConsumed', 'gpuFrames', 'gpuConsumed',
  'gpuDiscarded', 'sourceFallbacks', 'sourceFailures'];
const controls = ['casEnabled', 'casSharpness', 'casStage', 'feedbackEnabled'];

// Before the root cadence experiment no pacing fields existed. Preserve
// omission separately from malformed controls. Never echo arbitrary strings.
const allowedPacing = {
  rootPace: ['legacy', 'deadline', 'prearm', 'overlap', 'fresh'],
  gpuPacing: ['off', 'baseline', 'arrival'],
  paceStats: [false, true],
  rootController: ['default', 'active']
};
const pacingKeys = Object.keys(allowedPacing);
export function readPacingFields(row) {
  const fields = {};
  for (const key of pacingKeys) {
    if (row && Object.hasOwn(row, key)) fields[key] = allowedPacing[key].includes(row[key]) ? row[key] : null;
  }
  return fields;
}

export function formatPacing(h) {
  return pacingKeys.map(k => k + '=' + (h[k] === undefined ? 'unreported' : h[k] ?? 'invalid')).join(' ');
}

function checkPacing(header, settings, native) {
  const h = header ?? {};
  const errors = [];
  // The controller marker arrived after the first three controls. The
  // projector omits the legacy clock and disabled instrumentation.
  const declared = pacingKeys.some(k => Object.hasOwn(h, k));
  if (declared && ['rootPace', 'gpuPacing', 'paceStats'].some(k => !Object.hasOwn(h, k)))
    errors.push('partial session_header pacing controls');
  for (const k of pacingKeys) {
    if (h[k] === null || settings[k] === null) errors.push('invalid pacing control ' + k);
  }
  if (h.gpuRoot !== true || h.compositorRoute !== 'gpu_world') {
    if ((h.rootPace ?? 'legacy') !== 'legacy' || (h.gpuPacing ?? 'off') !== 'off' ||
        (h.rootController ?? 'default') !== 'default')
      errors.push('root-only pacing or controller on a non-root route');
  }
  if (settings.present) {
    if ((settings.rootPace ?? 'legacy') !== (h.rootPace ?? 'legacy')) errors.push('dev-settings.rootPace mismatch');
    if ((settings.paceStats ?? false) !== (h.paceStats ?? false)) errors.push('dev-settings.paceStats mismatch');
    if (settings.rootController !== h.rootController) errors.push('dev-settings.rootController mismatch');
    if (settings.gpuPacing !== undefined && settings.gpuPacing !== h.gpuPacing)
      errors.push('dev-settings.gpuPacing mismatch');
  }
  if (native?.batches && (native.invalid || native.mode !== h.gpuPacing || h.paceStats !== true))
    errors.push('gpu_pacing records contradict session_header');
  return errors;
}

// A terminal failure may retire the compositor before the counters can be
// sampled again. A normal session_end or an advancing HUD is not a fresh world.
function inspectWorldTail(session) {
  const thresholdMs = 2000;
  const rows = session.compositorTimings.filter(r => Number.isFinite(r.tMs)).sort((a, b) => a.tMs - b.tMs);
  const last = rows.at(-1);
  const end = session.sessionEnd?.tMs;
  let pending = null;
  for (const r of rows) {
    if (!r.worldGapAvailable || !Number.isFinite(r.currentNoNewWorldMs)) continue;
    if (r.currentNoNewWorldMs >= thresholdMs) {
      pending = r;
    } else if (pending && r.tMs > pending.tMs && r.ready === true &&
        r.compositorRoute === pending.compositorRoute && Number.isSafeInteger(pending.freshWorldFrames) &&
        Number.isSafeInteger(r.freshWorldFrames) && r.freshWorldFrames > pending.freshWorldFrames) {
      pending = null;
    }
  }
  const tail = {
    thresholdMs, lastTimingMs: last?.tMs ?? null, lastTimingUtc: last?.utc ?? null,
    lastCurrentNoNewWorldMs: last?.currentNoNewWorldMs ?? null,
    sessionEndMs: end ?? null,
    unobservedTailMs: last && Number.isFinite(end) && end >= last.tMs ? Math.round((end - last.tMs) * 1000) / 1000 : null,
    unresolved: pending !== null, lastLongGapMs: pending?.currentNoNewWorldMs ?? null,
    lastLongGapAtMs: pending?.tMs ?? null
  };
  const warnings = pending ? [
    `unresolved world-frame gap: currentNoNewWorldMs=${tail.lastLongGapMs} at tMs=${tail.lastLongGapAtMs}; no later fresh world confirmed; last compositor sample to session_end=${tail.unobservedTailMs ?? 'unknown'}ms (cause unknown)`
  ] : [];
  return {tail, warnings};
}

// The hidden player starts on a 1024x576 bootstrap surface. loaded=true and
// document.hidden do not describe whether the Host has a world to display.
// Use an aligned, conservative time fence, never the resolution itself.
function splitWarmup(session, alignment, render, ready, probes) {
  const min = rows => rows.reduce((t, r) => Number.isFinite(r.tMs) ? Math.min(t, r.tMs) : t, Infinity);
  const receipts = session.renderSchedulePresented.filter(r => r.sourceWidth > 0 && r.sourceHeight > 0);
  const firstPresented = min(receipts);
  const firstReady = min(ready);
  const firstGameplay = render.reduce((t, r) => Number.isFinite(r.tMs) && r.durationMs > 0
    ? Math.min(t, r.tMs - r.durationMs) : t, Infinity);
  const anchored = alignment.qpcAligned && alignment.utcStepBackwardCount === 0 &&
    Number.isFinite(alignment.clockDriftMs) && Math.abs(alignment.clockDriftMs) <= 500 &&
    Number.isFinite(firstPresented) && Number.isFinite(firstReady) && Number.isFinite(firstGameplay);
  const boundary = anchored ? Math.min(firstPresented, firstReady, firstGameplay) : null;
  // A mark near a clock boundary remains in the comparison. Unknown times are
  // never discarded. Never count a prewarm-only log as an active measurement.
  const cutoff = anchored ? boundary - Math.abs(alignment.clockDriftMs) - 1 : null;
  const warmup = [], active = [];
  for (const p of probes) {
    if (cutoff !== null && Number.isFinite(p.tMs) && p.tMs < cutoff) warmup.push(p);
    else active.push(p);
  }
  return { boundary, cutoff, active, warmup };
}

export function frameSourceEvidence(session, projector, ds, alignment) {
  const hdr = session.sessionHeader;
  const route = hdr?.compositorRoute;
  const gpu = route === 'gpu_world';
  const expected = gpu ? 'gpu-world' : 'wgc';
  const timings = session.compositorTimings;
  const ready = timings.filter(t => t.ready === true);
  const render = session.renderSamples.filter(s => s.gate === 'ready');
  const hosts = projector?.hostHeaders ?? [];
  const anchors = projector?.profileAnchors ?? [];
  const probes = projector?.probes?.filter(p => p.loaded) ?? [];
  const {boundary, cutoff, active, warmup} = splitWarmup(session, alignment, render, ready, probes);
  const producer = projector?.gpuPublisher ?? [];
  const rootEvents = projector?.gpuRootEvents ?? [];
  const modes = unique(timings.map(s => s.sourceMode).filter(v => v !== null));
  const peak = key => timings.reduce((max, s) => s[key] === null ? max : Math.max(max ?? 0, s[key]), null);
  const errors = new Set();
  const reject = reason => errors.add(reason);
  const counters = Object.fromEntries(copyCounters.map(k => [k, peak(k)]));
  const flightRoutes = unique(session.flightRecorderDumps.flatMap(d => d.entries.filter(e => e.kindCode === 3).map(e => e.route)));
  const gpuPresent = gpu || hdr?.gpuRoot === true || ds.gpuWorld === true || ds.gpuRoot === true ||
    producer.length > 0 || rootEvents.length > 0 || flightRoutes.some(r => r === 'gpu_world' || r === 'conflict') ||
    probes.some(p => p.texture === true || p.gpuRoot === true) ||
    hosts.some(h => h.route === 'gpu-world') || anchors.some(h => h.route === 'gpu-world') ||
    timings.some(t => t.compositorRoute === 'gpu_world' || t.sourceMode === 6 || t.gapRoute === 2 || t.gpuConsumed > 0);

  if (!['gpu_world', 'wgc'].includes(route)) reject('explicit Core compositorRoute must be wgc or gpu_world');
  // Packed logs preserve dev-settings but may drop the later startup log.
  // Archived .75 sessions predate the explicit page version.
  const playerVersion = /^swf2es-(0\.1\.7[58])$/.exec(hdr?.backendMode)?.[1] ?? null;
  const settings = projector?.devSettings ?? [];
  const starts = projector?.playerStarts ?? [];
  const versionIssues = [];
  if (!playerVersion) {
    reject('requires swf2es-0.1.75 or swf2es-0.1.78');
    if (hdr?.backendMode?.startsWith('swf2es-') || settings.some(s => s.playerVersion !== undefined) ||
        hosts.some(h => h.version !== '0.1.75') || starts.some(v => v !== '0.1.75'))
      versionIssues.push('missing or unknown Core player version');
  } else {
    if (!hosts.length || hosts.some(h => h.version !== playerVersion))
      versionIssues.push('Core/projector version mismatch or missing host');
    if (starts.some(v => v !== playerVersion))
      versionIssues.push('Core/player startup version mismatch');
    if ((playerVersion === '0.1.78' || settings.some(s => s.playerVersion !== undefined)) &&
        (!settings.length || settings.some(s => s.playerVersion !== playerVersion)))
      versionIssues.push('Core/dev-settings.playerVersion mismatch or missing');
  }
  if (typeof hdr?.gpuRoot !== 'boolean' || (!gpu && hdr.gpuRoot)) reject('missing or incompatible session_header.gpuRoot');
  if (!hosts.length || hosts.some(h => h.route !== expected || h.version !== playerVersion))
    reject('missing or inconsistent projector host route/version');
  if (!anchors.length || anchors.some(a => a.route !== expected || a.parentPid !== session.sessionStart?.pid ||
      a.runId !== session.sessionStart?.runId || (a.gpuRoot !== undefined && a.gpuRoot !== hdr?.gpuRoot)))
    reject('missing or inconsistent profile-anchor route/parentPid');
  if (flightRoutes.some(r => r !== route)) reject('flight recorder contradicts frame source');
  if (projector?.devSettings.some(s => s.runId !== session.sessionStart?.runId || s.parentPid !== session.sessionStart?.pid))
    reject('dev-settings and Core identity mismatch');
  if (projector?.webViewVersions.some(v => v !== hdr?.webViewVersion)) reject('WebView2 runtime differs from Core');
  if (ds.gpuWorld !== gpu || ds.gpuRoot !== hdr?.gpuRoot || ds.visual !== false)
    reject('inconsistent dev-settings.gpuWorld/gpuRoot/visual');
  if (hdr?.directVisualCombatFxSuppressed !== false) reject('unverified native combat effects');
  if (producer.some(s => !gpu || s.state === 'fault' || (s.hr !== null && s.hr !== 0) ||
      (s.published > 0 && (s.format !== 28 || s.published > s.received)))) reject('GPU publisher fault or unexpected route/format');
  if (rootEvents.some(s => !hdr?.gpuRoot || s.state === 'invalid_window' || s.visible !== false || !s.unparented))
    reject('GPU root was visible, parented or unexpected');
  if (!ready.length) reject('no ready compositor_timing');
  if (!active.length || probes.some(p => !(p.bufferWidth > 0 && p.bufferHeight > 0 && p.quality && p.requestedSamples > 0)))
    reject('missing projector sample/size/quality');
  if (boundary !== null && !active.some(p => Number.isFinite(p.tMs) && p.tMs >= boundary))
    reject('missing projector sample after initial presentation');
  if (probes.some(p => p.texture !== null && p.texture !== gpu)) reject('projector texture flag contradicts route');
  if (probes.some(p => p.gpuRoot !== undefined && p.gpuRoot !== hdr?.gpuRoot)) reject('projector probe contradicts gpuRoot');
  if (probes.some(p => p.interpolationEnabled !== false)) reject('interpolation not verified off');
  if (!render.length || render.some(s => !s.quality || !Number.isSafeInteger(s.renderTier) || s.renderTier < 0 || s.admitted !== true))
    reject('missing accepted render quality/tier');
  for (const t of timings) {
    if (t.compositorRoute !== route || (t.sourceMode !== null && t.sourceMode !== (gpu ? 6 : 0)) ||
        (t.gapRoute !== null && t.gapRoute !== (gpu ? 2 : 0))) reject('mixed or mislabeled native route/sourceMode/gapRoute');
    if (t.sourceFailures > 0 || t.sourceFallbacks > 0) reject('source failures or fallbacks');
    if (gpu ? t.wgcSessionAttempts > 0 || t.wgcFrames > 0 || t.wgcConsumed > 0
            : t.gpuFrames > 0 || t.gpuConsumed > 0 || t.gpuDiscarded > 0)
      reject('unexpected alternate-source activity (WGC/GPU)');
    if (t.ready !== true) continue;
    if (!t.worldGapAvailable || t.sourceMode === null || t.gapRoute === null || copyCounters.some(k => t[k] === null))
      reject('incomplete ready source counters');
    if (t.wgcConsumed > t.wgcFrames || t.gpuConsumed + t.gpuDiscarded > t.gpuFrames)
      reject('inconsistent source counts');
    if (!(t.width > 0 && t.height > 0 && t.outputWidth > 0 && t.outputHeight > 0))
      reject('missing ready source or output extent');
  }
  const consumed = ready.some(t => t.freshWorldFrames > 0 && (gpu
    ? t.gpuConsumed > 0 : t.wgcSessionAttempts > 0 && t.wgcConsumed > 0));
  if (!consumed) reject('no positive ready consumption and fresh-world receipt');
  const displayControls = Object.fromEntries(controls.map(k => [k, unique(ready.map(t => t[k]))]));
  return {
    ...inspectWorldTail(session),
    playerVersion, versionIssues,
    playerVersions: {
      hosts: unique(hosts.map(h => h.version)), starts: unique(starts),
      settings: unique(settings.map(s => s.playerVersion ?? null))
    },
    pacingIssues: checkPacing(hdr, ds, session.nativePacing),
    nativePacing: session.nativePacing,
    gpuPresent, invalidFlags: hdr?.invalidGpuRoot || (ds.present && (ds.gpuWorld === null || ds.gpuRoot === null)),
    route: route ?? null, gpuRoot: hdr?.gpuRoot ?? null, consumed, modes, peakCounters: counters, flightRoutes,
    displayControls,
    producerLast: producer.at(-1) ?? null,
    gpuRootStates: unique(rootEvents.map(s => s.state)),
    projectorLast: probes.length ? {
      requested: probes.at(-1).requested, skippedGpu: probes.at(-1).skippedGpu
    } : null,
    readyGeometry: unique(ready.map(t => t.width + 'x' + t.height + '→' + t.outputWidth + 'x' + t.outputHeight)),
    renderSettings: unique(render.map(s => s.quality + '/' + s.renderTier)),
    warmup: {
      boundaryMs: boundary, excludeBeforeMs: cutoff, probes: warmup.length,
      buffers: unique(warmup.map(p => p.bufferWidth + 'x' + p.bufferHeight)),
      qualityAndSamples: unique(warmup.map(p => p.quality + '/' + p.requestedSamples))
    },
    activeProbes: active.length,
    projectorBuffers: unique(active.map(p => p.bufferWidth + 'x' + p.bufferHeight)),
    qualityAndSamples: unique(active.map(p => p.quality + '/' + p.requestedSamples)),
    issues: [...errors]
  };
}

// Keep the default #609 same-route rule, even if the only difference is GPU topology.
export function validateFrameSources(a, b, explicit, issues) {
  const left = a.header.frameSource;
  const right = b.header.frameSource;
  const topologyChanged = left.gpuRoot !== right.gpuRoot;
  const isPair = [left.route, right.route].sort().join('/') === 'gpu_world/wgc';
  for (const [name, arm] of [['A', left], ['B', right]]) {
    for (const issue of [...arm.versionIssues, ...arm.pacingIssues]) issues.push('Arm ' + name + ': ' + issue);
    if (arm.invalidFlags) issues.push('Arm ' + name + ': malformed GPU flag');
    if (explicit || arm.gpuPresent) {
      for (const issue of arm.issues) issues.push('Arm ' + name + ': ' + issue);
    }
  }
  const changedControls = pacingKeys.filter(k => a.header[k] !== b.header[k]);
  for (const key of changedControls) {
    // Instrumentation exists on both sides. Only the GPU arm can use a
    // private clock, native arrival scheduler or active hidden controller.
    if (!explicit || key === 'paceStats') issues.push('pacing control mismatch: ' + key);
  }
  if (!explicit) {
    if (topologyChanged && (left.gpuRoot || right.gpuRoot)) issues.push('gpuRoot topology mismatch');
    return null;
  }
  if (!isPair) issues.push('--frame-source requires exactly one WGC and one GPU arm');
  for (const key of ['imageDecoding', 'imagesAtUse']) {
    if (a.header.devSettings[key] !== b.header.devSettings[key]) issues.push('frame source and ' + key + ' both changed');
  }
  const match = (key, x, y) => {
    if (!x.length || !y.length || JSON.stringify(x) !== JSON.stringify(y))
      issues.push('frame-source control mismatch or missing: ' + key);
  };
  for (const key of ['readyGeometry', 'renderSettings', 'projectorBuffers', 'qualityAndSamples']) {
    match(key, left[key], right[key]);
  }
  for (const key of controls) {
    const x = left.displayControls[key], y = right.displayControls[key];
    match(key, x, y);
    if (x.includes(null) || y.includes(null) || x.length > 1 || y.length > 1) issues.push('missing or changing ' + key);
  }
  const scenes = arm => arm.pacing.render.byScene.map(s => Object.keys(s.tierDurationMs).sort());
  match('ready scene tier sequence', scenes(a), scenes(b));
  const sizes = arm => arm.pacing.render.resolutionTimeline.map(s => s.size);
  if (sizes(a).length || sizes(b).length) match('presented resolution sequence', sizes(a), sizes(b));
  const scope = topologyChanged ? 'frame source + hidden GPU root' : 'frame source only';
  return { includesTopologyChange: topologyChanged, scope, changedControls };
}
