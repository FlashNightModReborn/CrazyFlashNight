import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { deflateRawSync } from 'node:zlib';
import {
  compareSessions,
  inspectDiagnosticZip,
  runCli,
  summarizeSession
} from './index.mjs';
import { parseSessionText } from './lib/parse-session.mjs';
import { parseProjectorText, alignProjectorTimeline } from './lib/parse-projector.mjs';
import { buildSummary, formatSummaryText } from './lib/summarize.mjs';
import { buildComparison, formatComparisonText } from './lib/compare.mjs';
import {
  computeCrc32,
  extractZipEntryBuffer,
  inspectDiagnosticZipBuffer,
  readZipEntries
} from './lib/zip-reader.mjs';
import { computeTrajectory, extractTopLevelRawIntTokens, toBigIntSafe } from './lib/stats.mjs';

const QPC_FREQ = 10_000_000; // 10 MHz
const QPC_ORIGIN = 1_000_000_000;
const UTC_ORIGIN = '2026-12-31T05:00:00.0000000Z';
const UTC_ORIGIN_MS = Date.parse(UTC_ORIGIN);

function isoAt(offsetMs) {
  return new Date(UTC_ORIGIN_MS + offsetMs).toISOString();
}

function makeEnv(event, offsetMs, writeSeq, runId, extra = {}) {
  return JSON.stringify({
    event,
    utc: isoAt(offsetMs),
    elapsedMs: offsetMs,
    v: 2,
    runId,
    tMs: offsetMs,
    tid: 1,
    tier: extra.tier ?? 1,
    writeSeq,
    ...extra
  });
}

function makeBaseSessionLines(runId, overrides = {}) {
  let seq = 1;
  const lines = [];
  lines.push(
    makeEnv('session_start', 0, seq++, runId, {
      schema: 'cf7.perf-profile.v2',
      sessionId: 'sess-' + runId.slice(0, 8),
      utcOrigin: UTC_ORIGIN,
      qpcOrigin: overrides.qpcOrigin ?? QPC_ORIGIN,
      qpcSessionStart: overrides.qpcOrigin ?? QPC_ORIGIN,
      qpcFreq: overrides.qpcFreq ?? QPC_FREQ,
      is64BitProcess: true,
      is64BitOS: true,
      processorCount: 8,
      pid: 4242,
      coreMvid: '11111111-2222-3333-4444-555555555555',
      coreFileVersion: '2.7.0.0',
      buildIdentity: overrides.buildIdentity !== undefined ? overrides.buildIdentity : 'a'.repeat(64),
      buildIdentityReason: null,
      taskProgress: null,
      taskProgressReason: 'not_exported',
      quotaOvershootBytes: 0
    })
  );
  if (overrides.includeHeader !== false) {
    lines.push(
      makeEnv('session_header', 50, seq++, runId, {
        runtimeMode: overrides.runtimeMode ?? 'candidate',
        backendMode: overrides.backendMode ?? 'swf2es',
        compositorRoute: overrides.compositorRoute ?? 'wgc',
        payloadClosureHash:
          overrides.payloadClosureHash !== undefined ? overrides.payloadClosureHash : 'b'.repeat(64),
        coreSha256: overrides.coreSha256 !== undefined ? overrides.coreSha256 : 'c'.repeat(64),
        webViewVersion: overrides.webViewVersion ?? '134.0.3124.93',
        gpuPreferenceMode: overrides.gpuPreferenceMode ?? 'auto',
        flashPlayerLeaf: overrides.flashPlayerLeaf ?? 'CF7.Swf2Es.Dev.exe',
        flashPlayerIs64Bit: overrides.flashPlayerIs64Bit ?? true,
        panelTimingEnabled: overrides.panelTimingEnabled ?? false,
        hudProfileRequested: overrides.hudProfileRequested ?? false,
        profileDeepRequested: overrides.profileDeepRequested ?? false,
        triggerEnabled: overrides.triggerEnabled ?? true,
        directVisualCombatFxSuppressed: overrides.directVisualCombatFxSuppressed ?? false
      })
    );
  }
  return { lines, nextSeq: () => seq++ };
}

function makeProjectorLog({
  runId,
  devSettingsRunId = undefined,
  route = 'wgc',
  imageDecoding = 'load',
  imagesAtUse = false,
  includeAnchor = true,
  anchorQpcOrigin = QPC_ORIGIN,
  anchorQpcFreq = QPC_FREQ,
  anchorLocalQpcFreq = QPC_FREQ,
  anchorDriftMs = 0,
  includeDevSettings = true,
  extraDevSettings = [],
  decodedBitmapBytesSeries = [441 * 1024 * 1024, 441 * 1024 * 1024],
  firstUseWindowSpikes = [],
  includeBitmapsInProbes = true,
  storageWrites = [],
  storageSlowReads = [],
  storageReadErrors = [],
  cleanShutdown = true,
  receiptLoss = false,
  includeFinalLogStats = true,
  webViewVersion = '134.0.3124.93',
  bufferWidth = 1024,
  bufferHeight = 576
}) {
  const lines = [];
  const line = (offsetMs, payload) => `${isoAt(offsetMs)} ${payload}`;
  lines.push(line(100, `swf2es-0.1.75 Git host route=${route}`));
  if (includeAnchor) {
    lines.push(
      line(
        120 + anchorDriftMs,
        JSON.stringify({
          type: 'profile-anchor',
          v: 2,
          runId,
          pid: 9001,
          parentPid: 4242,
          route,
          qpcOrigin: anchorQpcOrigin,
          qpcFreq: anchorQpcFreq,
          localQpcTicks: anchorQpcOrigin + 120 * 10_000,
          localQpcFreq: anchorLocalQpcFreq,
          utcOrigin: UTC_ORIGIN
        })
      )
    );
  }
  lines.push(line(150, `WebView2 ${webViewVersion}`));
  lines.push(line(180, 'player-ready'));
  if (includeDevSettings) {
    lines.push(
      line(
        200,
        JSON.stringify({
          type: 'dev-settings',
          runId: devSettingsRunId !== undefined ? devSettingsRunId : runId,
          parentPid: 4242,
          phaseProfile: true,
          visual: route === 'visual-hud',
          imageDecoding,
          drawer: 'auto',
          deProfile: false,
          skipUnchanged: false,
          imagesAtUse,
          autoDrawerReady: true
        })
      )
    );
  }
  for (let i = 0; i < extraDevSettings.length; i++) {
    lines.push(line(210 + i, JSON.stringify({ type: 'dev-settings', ...extraDevSettings[i] })));
  }

  let totalDecodes = 0;
  let totalMs = 0;
  let totalMaxMs = 0;
  let totalOver33 = 0;
  let totalOver100 = 0;

  decodedBitmapBytesSeries.forEach((bytes, i) => {
    const t = 3000 * (i + 1);
    const sp = firstUseWindowSpikes[i] ?? { decodes: 0, totalMs: 0, maxMs: 0, over33: 0, over100: 0, errors: 0 };
    totalDecodes += sp.decodes;
    totalMs += sp.totalMs;
    totalMaxMs = Math.max(totalMaxMs, sp.maxMs);
    totalOver33 += sp.over33;
    totalOver100 += sp.over100;

    const bmp = includeBitmapsInProbes
      ? {
          decodedImageScope: 'observable_buffers_excluding_lazy_lossless',
          startupDecodedUncovered: imageDecoding === 'load',
          libraries: 143,
          decodedBitmapCount: Math.max(1, Math.round(bytes / (1024 * 1024))),
          decodedBitmapBytes: bytes,
          pendingLateCount: imageDecoding === 'first-use' ? Math.max(0, 490 - totalDecodes) : 0,
          lateDecodedCount: imageDecoding === 'first-use' ? totalDecodes : 0,
          window: sp,
          total: {
            decodes: totalDecodes,
            totalMs,
            maxMs: totalMaxMs,
            over33: totalOver33,
            over100: totalOver100,
            errors: 0
          }
        }
      : null;

    lines.push(
      line(
        t,
        JSON.stringify({
          type: 'probe',
          final: i + 1 === decodedBitmapBytesSeries.length,
          loaded: true,
          visible: true,
          frame: 100 + i * 90,
          steps: 90 * (i + 1),
          draws: 90 * (i + 1),
          bufferWidth,
          bufferHeight,
          quality: 'MEDIUM',
          requestedSamples: 2,
          displayBitmapCount: 2,
          displayBitmapBytes: 128 * 1024,
          bitmaps: bmp,
          interpolationEnabled: false,
          errors: 0,
          storageErrors: 0
        })
      )
    );

    // Emit phase-profile with the SAME bmp snapshot to verify NO double-counting!
    lines.push(
      line(
        t + 1,
        JSON.stringify({
          type: 'phase-profile',
          version: 1,
          seq: i + 1,
          originMs: UTC_ORIGIN_MS,
          windowBeginMs: t - 3000,
          windowEndMs: t,
          dropped: 0,
          fields: ['at', 'source', 'steps', 'gap', 'idle', 'advance', 'draw', 'flush', 'requestFrame', 'busy'],
          rows: [
            [t - 100, 'raf', 1, 33.3, 18.0, 9.5, 4.2, 0.8, null, 15.1],
            [t - 50, 'raf', 1, 33.4, 10.0, 45.0, 22.0, 3.0, null, 72.5]
          ],
          bitmaps: bmp
        })
      )
    );
  });

  const storageEvents = [
    ...storageWrites.map(w => ({
      tMs: w.tMs,
      payload: `event=dev_storage id=${w.id} op=${w.op ?? 'write'} result=${w.result ?? 'verified'} sha256=${'f'.repeat(64)} bytes=${w.bytes} elapsed=${w.elapsed}`
    })),
    ...storageSlowReads.map(r => ({
      tMs: r.tMs,
      payload: `event=dev_storage_read result=ok bytes=${r.bytes} elapsed=${r.elapsed}`
    })),
    ...storageReadErrors.map(e => ({
      tMs: e.tMs,
      payload: `event=dev_storage op=read result=${e.result ?? 'unconfirmed'}`
    }))
  ].sort((a, b) => a.tMs - b.tMs);

  for (const se of storageEvents) {
    lines.push(line(se.tMs, se.payload));
  }

  lines.push(
    line(
      60000,
      `event=dev_projector_shutdown phase=ack id=stop123 clean=${cleanShutdown ? 'True' : 'False'} elapsed=42 attempts=1 verified=1 storageErrors=0 visualHudFault=False exitCode=${cleanShutdown ? 0 : 2}`
    )
  );
  if (receiptLoss) {
    lines.push(
      line(
        60050,
        'event=dev_projector_receipt_loss count=3 queueDrops=3 writeFailures=0 flushUncertain=0 ioFailure=false incomplete=true'
      )
    );
  }
  if (includeFinalLogStats) {
    lines.push(
      line(
        60060,
        `event=dev_projector_log_stats receiptDrops=${receiptLoss ? 3 : 0} receiptWriteFailures=0 receiptFlushUncertain=0 telemetryDrops=0 byteDrops=0 closingDrops=0 ioFailure=false incomplete=${receiptLoss ? 'true' : 'false'}`
      )
    );
  }

  return lines.join('\n') + '\n';
}

// Build a real ZIP archive (supporting STORED and DEFLATE) for inspect-zip tests.
function buildTestZip(files) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.name, 'utf8');
    const rawBuf = Buffer.isBuffer(file.data) ? file.data : Buffer.from(file.data, 'utf8');
    const method = file.method ?? 8;
    const compBuf = method === 8 ? deflateRawSync(rawBuf) : rawBuf;
    const crc = file.corruptCrc ? (computeCrc32(rawBuf) ^ 0x12345678) >>> 0 : computeCrc32(rawBuf);
    const declaredUncomp = file.declaredUncompSize ?? rawBuf.length;
    const declaredComp = file.declaredCompSize ?? compBuf.length;

    const loc = Buffer.alloc(30);
    loc.writeUInt32LE(0x04034b50, 0);
    loc.writeUInt16LE(20, 4);
    loc.writeUInt16LE(0x0800, 6);
    loc.writeUInt16LE(method, 8);
    loc.writeUInt32LE(crc, 14);
    loc.writeUInt32LE(declaredComp, 18);
    loc.writeUInt32LE(declaredUncomp, 22);
    loc.writeUInt16LE(nameBuf.length, 26);
    loc.writeUInt16LE(0, 28);

    localParts.push(loc, nameBuf, compBuf);

    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(file.versionMadeBy ?? 20, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(0x0800, 8);
    cen.writeUInt16LE(method, 10);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(declaredComp, 20);
    cen.writeUInt32LE(declaredUncomp, 24);
    cen.writeUInt16LE(nameBuf.length, 28);
    cen.writeUInt16LE(0, 30);
    cen.writeUInt16LE(0, 32);
    cen.writeUInt32LE(file.externalAttr ?? 0, 38);
    cen.writeUInt32LE(offset, 42);

    centralParts.push(cen, nameBuf);
    offset += loc.length + nameBuf.length + compBuf.length;
  }

  const cdBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

describe('Profile Log v2 parsing & summary', () => {
  it('parses full v2 session with startup/teardown spans, resources, AudioV2, and strict gate=ready pacing', async () => {
    const runId = '0123456789abcdef0123456789abcdef';
    const { lines, nextSeq } = makeBaseSessionLines(runId);

    lines.push(makeEnv('span', 800, nextSeq(), runId, { name: 'startup.map_world_content', durationMs: 142.5, detail: null }));
    lines.push(makeEnv('mark', 1200, nextSeq(), runId, { name: 'game.first_frame', detail: 'ok' }));

    const readyMaxes = [33, 34, 35, 38, 42, 50, 72, 85, 110, 145];
    readyMaxes.forEach((maxMs, idx) => {
      const fps = idx < 2 ? 30.0 : idx >= 8 ? 20.0 : 28.0;
      lines.push(
        makeEnv('render_sample', 5000 + idx * 1000, nextSeq(), runId, {
          scene: 10, seq: idx + 1, fps, frames: Math.round(fps), durationMs: 1000,
          longFrames: maxMs > 100 ? 1 : 0, maxFrameMs: maxMs, quality: 'MEDIUM',
          renderTier: 0, command: 1, admitted: true, gate: 'ready', recoveryMs: 0, as2Breakdown: null
        })
      );
    });
    lines.push(
      makeEnv('render_sample', 16000, nextSeq(), runId, {
        scene: 10, seq: 11, fps: 1.0, frames: 1, durationMs: 1000,
        longFrames: 1, maxFrameMs: 999, quality: 'MEDIUM', renderTier: 0,
        command: 1, admitted: false, gate: 'paused', recoveryMs: 0, as2Breakdown: null
      })
    );

    for (let i = 0; i < 3; i++) {
      const tMs = i * 60_000;
      const corePriv = (100 + i * 10) * 1024 * 1024;
      const playerPriv = (300 + i * 20) * 1024 * 1024;
      const wv1Priv = 120 * 1024 * 1024;
      const wv2Priv = 80 * 1024 * 1024;
      const totalPriv = corePriv + playerPriv + wv1Priv + wv2Priv;
      lines.push(
        makeEnv('process_resources', tMs, nextSeq(), runId, {
          system: {
            availPhysBytes: (2000 - i * 200) * 1024 * 1024,
            totalPhysBytes: 8192 * 1024 * 1024,
            commitTotalBytes: (11000 + i * 500) * 1024 * 1024,
            commitLimitBytes: 15500 * 1024 * 1024
          },
          clr: {
            gcGen0: 10 + i * 5, gcGen1: 2 + i, gcGen2: 1 + (i === 2 ? 1 : 0),
            gcHeapBytes: (40 + i * 5) * 1024 * 1024, gcPauseMs: 5.0 + i * 2.5,
            threadPoolThreads: 8 + i, threadPoolPending: i
          },
          processes: [
            { role: 'core', image: 'CRAZYFLASHER7MercenaryEmpire.Core.exe', pid: 4242, ppid: 1, is64Bit: true, wsBytes: corePriv, privateBytes: corePriv, handleCount: 500 + i * 10, gdiHandles: 40 + i, userHandles: 30 + i, pageFaultsTotal: 1000 + i * 50, pageFaultsDelta: i === 0 ? null : 50, cpuPct: 4.5 },
            { role: 'player', image: 'CF7.Swf2Es.Dev.exe', pid: 9001, ppid: 4242, is64Bit: true, wsBytes: playerPriv, privateBytes: playerPriv, handleCount: 400, gdiHandles: 20, userHandles: 15, pageFaultsTotal: 5000 + i * 200, pageFaultsDelta: i === 0 ? null : 200, cpuPct: 18.0 },
            { role: 'webview2', image: 'msedgewebview2.exe', pid: 9010, ppid: 9001, is64Bit: true, wsBytes: wv1Priv, privateBytes: wv1Priv, handleCount: 300, gdiHandles: 10, userHandles: 10, pageFaultsTotal: 2000, pageFaultsDelta: 10, cpuPct: 6.0 },
            { role: 'webview2', image: 'msedgewebview2.exe', pid: 9011, ppid: 4242, is64Bit: true, wsBytes: wv2Priv, privateBytes: wv2Priv, handleCount: 200, gdiHandles: 5, userHandles: 5, pageFaultsTotal: 1500, pageFaultsDelta: 5, cpuPct: 2.0 }
          ],
          totals: {
            count: 4, wsBytes: totalPriv, privateBytes: totalPriv,
            handleCount: 1400 + i * 10, gdiHandles: 75 + i, userHandles: 60 + i,
            pageFaultsDelta: i === 0 ? 15 : 265, cpuPct: 30.5
          }
        })
      );
    }

    lines.push(
      makeEnv('audio_counters', 5000, nextSeq(), runId, {
        ready: true, audioReadyGeneration: 1, deviceGeneration: 1,
        loadedSfx: 120, failedSfx: 0, overrides: 2, bgmPlaying: true,
        sfxPlayed: 50, sfxPlayedDelta: null, sfxThrottled: 1, sfxStartFailure: 0,
        sfxRecoveryDrops: 0, sfxPreReadyDrops: 2, sfxStaleGenDrops: 0, sfxUnknownId: 0,
        bgmClipCount: 0, sfxClipCount: 1, bgmDeviceInterruptCount: 0, sfxDeviceInterruptCount: 0,
        bgmFrameCount: 48000, sfxFrameCount: 24000, meterSemantics: 'passive_snapshot_only'
      })
    );
    lines.push(
      makeEnv('audio_counters', 10000, nextSeq(), runId, {
        ready: true, audioReadyGeneration: 1, deviceGeneration: 2,
        loadedSfx: 120, failedSfx: 0, overrides: 2, bgmPlaying: true,
        sfxPlayed: 95, sfxPlayedDelta: null, sfxThrottled: 3, sfxStartFailure: 0,
        sfxRecoveryDrops: 1, sfxPreReadyDrops: 2, sfxStaleGenDrops: 0, sfxUnknownId: 0,
        bgmClipCount: 0, sfxClipCount: 1, bgmDeviceInterruptCount: 1, sfxDeviceInterruptCount: 0,
        bgmFrameCount: 96000, sfxFrameCount: 48000, meterSemantics: 'passive_snapshot_only'
      })
    );

    lines.push(makeEnv('teardown_span', 120100, nextSeq(), runId, { component: 'help_surface', phase: 'total', durationMs: 12.4, clean: true, errorType: null, detail: 'closeMs=8.100 sceneMs=4.300' }));
    lines.push(makeEnv('teardown_span', 120200, nextSeq(), runId, { component: 'intel_surface', phase: 'total', durationMs: 9.8, clean: true, errorType: null, detail: 'closeMs=6.200 sceneMs=3.600' }));
    lines.push(makeEnv('teardown_span', 120300, nextSeq(), runId, { component: 'web_overlay', phase: 'begin', durationMs: null, clean: true, errorType: null, detail: 'webview_dispose' }));
    lines.push(makeEnv('teardown_span', 120450, nextSeq(), runId, { component: 'web_overlay', phase: 'webview_dispose', durationMs: 150.25, clean: true, errorType: null, detail: null }));
    lines.push(makeEnv('teardown_span', 120460, nextSeq(), runId, { component: 'web_overlay', phase: 'total', durationMs: 165.0, clean: true, errorType: null, detail: null }));
    lines.push(makeEnv('teardown_span', 120500, nextSeq(), runId, { component: 'world_compositor', phase: 'stop_capture', durationMs: 28.75, clean: true, errorType: null, detail: null }));

    lines.push(
      makeEnv('session_end', 120600, nextSeq(), runId, {
        reason: 'shutdown', bytesWritten: 18500, truncated: false, droppedAfterCap: 0,
        drops: { normalOverflow: 0, priorityOverflow: 0, closingDropped: 1, serializeFailed: 0 }
      })
    );

    const parsed = await parseSessionText(lines.join('\n'));
    const summary = buildSummary(parsed, null);

    assert.equal(summary.header.runId, runId);
    assert.equal(summary.header.compositorRoute, 'wgc');
    assert.equal(summary.header.flashPlayerIs64Bit, true);
    assert.equal(summary.header.integrity.totalDrops, 1);
    assert.equal(summary.header.integrity.writeSeqGaps, 0);

    assert.equal(summary.lifecycle.startupSpans.length, 1);
    assert.equal(summary.lifecycle.teardown.highlights.webViewDispose.orphanBegin, false);
    assert.equal(summary.lifecycle.teardown.highlights.webViewDispose.maxMs, 150.25);
    assert.equal(summary.lifecycle.teardown.highlights.stopCapture.maxMs, 28.75);

    assert.equal(summary.pacing.render.totalSamples, 11);
    assert.equal(summary.pacing.render.readySamples, 10);
    assert.equal(summary.pacing.render.overall.maxFrameMs.max, 145);
    assert.equal(summary.pacing.render.overall.over67Samples, 4);
    assert.equal(summary.pacing.render.overall.over100Samples, 2);
    assert.equal(summary.pacing.render.head.weightedFps, 30);
    assert.equal(summary.pacing.render.tail.weightedFps, 20);

    assert.equal(summary.resources.processTree.totals.privateMiB.slopePerMin, 30);
    assert.equal(summary.resources.processTree.byRole.webview2.maxProcessCount, 2);
    assert.equal(summary.resources.processTree.byRole.webview2.privateMiB.r2, null); // M05 constant Y -> r2: null
    assert.equal(summary.resources.system.availPhysMiB.min, 1600);
    assert.equal(summary.resources.audioV2.deviceGenerationChanges, 1);

    const text = formatSummaryText(summary);
    assert.match(text, /freeze_probe: 0 observed events/); // M14
  });
});

describe('H01 + H02 + H04 + M01 + M02: 64-bit QPC precision, domain rejection, storage read separation, and projector alignment', () => {
  it('preserves >2^53 64-bit QPC integers before JSON.parse and aligns exact elapsed ms (H01)', async () => {
    const runId = '00112233445566778899aabbccddeeff';
    // 9007199254740993 exceeds Number.MAX_SAFE_INTEGER (9007199254740991)!
    const originStr = '9007199254740993';
    const ticksStr = '9007199255940993'; // exactly +1_200_000 ticks = +120.000 ms @ 10MHz
    const sessionLine = `{"event":"session_start","utc":"${UTC_ORIGIN}","elapsedMs":0,"v":2,"runId":"${runId}","tMs":0,"tid":1,"tier":1,"writeSeq":1,"schema":"cf7.perf-profile.v2","utcOrigin":"${UTC_ORIGIN}","qpcOrigin":${originStr},"qpcSessionStart":${originStr},"qpcFreq":10000000}`;
    const anchorLine = `${isoAt(120)} {"type":"profile-anchor","v":2,"runId":"${runId}","pid":9,"parentPid":4,"route":"wgc","qpcOrigin":${originStr},"qpcFreq":10000000,"localQpcTicks":${ticksStr},"localQpcFreq":10000000,"utcOrigin":"${UTC_ORIGIN}"}`;

    assert.equal(toBigIntSafe(Number(originStr)), null); // unsafe IEEE-754 rejected
    assert.equal(extractTopLevelRawIntTokens(sessionLine, ['qpcOrigin']).qpcOrigin, originStr);

    const session = await parseSessionText(sessionLine);
    const projector = await parseProjectorText(anchorLine);
    assert.equal(session.sessionStart.qpcOrigin, 9007199254740993n);
    assert.equal(projector.profileAnchor.localQpcTicks, 9007199255940993n);

    const align = alignProjectorTimeline(session, projector);
    assert.equal(align.status, 'qpc_aligned');
    assert.equal(align.qpcAligned, true);
    assert.equal(align.anchorTMs, 120);
    assert.equal(align.clockDriftMs, 0);
  });

  it('rejects mismatched QPC origin/frequency instead of reporting qpc_aligned (H02)', async () => {
    const runId = 'fedcba9876543210fedcba9876543210';
    const { lines } = makeBaseSessionLines(runId);
    const session = await parseSessionText(lines.join('\n'));

    const badOriginProj = await parseProjectorText(
      makeProjectorLog({ runId, anchorQpcOrigin: QPC_ORIGIN + 999999 })
    );
    const badOriginAlign = alignProjectorTimeline(session, badOriginProj);
    assert.equal(badOriginAlign.qpcAligned, false);
    assert.equal(badOriginAlign.status, 'rejected_qpc_mismatch');
    assert.ok(badOriginAlign.warnings.some(w => w.includes('rejected_qpc_mismatch')));

    const badFreqProj = await parseProjectorText(
      makeProjectorLog({ runId, anchorLocalQpcFreq: 1_000_000 })
    );
    const badFreqAlign = alignProjectorTimeline(session, badFreqProj);
    assert.equal(badFreqAlign.qpcAligned, false);
    assert.equal(badFreqAlign.status, 'rejected_qpc_mismatch');

    const driftedProj = await parseProjectorText(makeProjectorLog({ runId, anchorDriftMs: 1800 }));
    const driftedAlign = alignProjectorTimeline(session, driftedProj);
    assert.equal(driftedAlign.qpcAligned, true);
    assert.equal(driftedAlign.clockDriftMs, 1800);
    assert.ok(driftedAlign.warnings.some(w => w.includes('clock_drift_detected')));

    const noAnchorProj = await parseProjectorText(makeProjectorLog({ runId, includeAnchor: false }));
    const noAnchorAlign = alignProjectorTimeline(session, noAnchorProj);
    assert.equal(noAnchorAlign.status, 'utc_fallback_missing_anchor');
  });

  it('routes failed DevStorage reads separately from writes (H04), counts phase-profile gaps accurately (M01), and handles display-only probes without fabricating 0 decode metrics (H03)', async () => {
    const runId = 'abcdef0123456789abcdef0123456789';
    const { lines } = makeBaseSessionLines(runId);
    const session = await parseSessionText(lines.join('\n'));

    // Display-only probes (bitmaps: null) + failed read (op=read result=unconfirmed) + real write
    const projText =
      makeProjectorLog({
        runId,
        includeBitmapsInProbes: false,
        storageWrites: [{ tMs: 10000, id: 1, bytes: 1024, elapsed: 40.5, result: 'verified' }],
        storageReadErrors: [{ tMs: 12000, result: 'unconfirmed' }],
        storageSlowReads: [{ tMs: 15000, bytes: 8192, elapsed: 38.0 }]
      }) +
      `${isoAt(25000)} ${JSON.stringify({ type: 'phase-profile', version: 1, seq: 5, rows: [], dropped: 0 })}\n` +
      `${isoAt(28000)} ${JSON.stringify({ type: 'phase-profile', version: 1, seq: 6, rows: [], dropped: 0 })}\n`;

    const proj = await parseProjectorText(projText);
    // M01: seqs are 1, 2, 5, 6 -> exactly 2 missing reports (3 and 4), NOT 3!
    assert.equal(proj.phaseProfileSeqGaps, 2);
    assert.equal(proj.storageWrites.length, 1);
    assert.equal(proj.storageReadErrors.length, 1);

    const summary = buildSummary(session, proj);
    // H04: failed read did NOT pollute write count or write errorCount!
    assert.equal(summary.resources.devStorage.writes.count, 1);
    assert.equal(summary.resources.devStorage.writes.errorCount, 0);
    assert.equal(summary.resources.devStorage.readErrors.count, 1);
    assert.equal(summary.resources.devStorage.slowReads.count, 1);

    // H03: displayBitmapBytes present, but bitmaps telemetry absent -> firstUseDecode MUST be null!
    assert.equal(summary.resources.projectorBitmaps.bitmapTelemetryAvailable, false);
    assert.equal(summary.resources.projectorBitmaps.firstUseDecode, null);
    assert.equal(summary.resources.projectorBitmaps.displayBitmapMiB.peak, 0.13);

    // H03: zero ready render samples -> over67/over100/longFrames MUST be null, not 0!
    assert.equal(summary.pacing.render.overall.over67Samples, null);
    assert.equal(summary.pacing.render.overall.longFramesTotal, null);
  });

  it('auto-discovers matching projector log by runId, deduplicates paired bitmaps while retaining standalone shutdown drain (M02)', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cf7-prof-align-'));
    try {
      const perfDir = path.join(tmpDir, 'logs', 'perf-sessions');
      const projDir = path.join(tmpDir, 'tmp', 'swf2es-dev', 'profile');
      await fs.mkdir(perfDir, { recursive: true });
      await fs.mkdir(projDir, { recursive: true });

      const runId = '1234567890abcdef1234567890abcdef';
      const { lines } = makeBaseSessionLines(runId);
      const sessionPath = path.join(perfDir, `20261231T050000.0000000Z-4242-${runId}.jsonl`);
      await fs.writeFile(sessionPath, lines.join('\n') + '\n', 'utf8');

      const extraFinalPhase = `${isoAt(59000)} ${JSON.stringify({
        type: 'phase-profile',
        version: 1,
        seq: 3,
        dropped: 0,
        rows: [],
        bitmaps: {
          decodedImageScope: 'observable_buffers_excluding_lazy_lossless',
          startupDecodedUncovered: false,
          libraries: 143,
          decodedBitmapCount: 95,
          decodedBitmapBytes: 95 * 1024 * 1024,
          pendingLateCount: 480,
          lateDecodedCount: 10,
          window: { decodes: 3, totalMs: 120, maxMs: 110, over33: 1, over100: 1, errors: 0 },
          total: { decodes: 10, totalMs: 425.5, maxMs: 185.2, over33: 4, over100: 2, errors: 0 }
        }
      })}\n`;

      await fs.writeFile(
        path.join(projDir, 'projector-9001.log'),
        makeProjectorLog({
          runId,
          imageDecoding: 'first-use',
          imagesAtUse: true,
          decodedBitmapBytesSeries: [10 * 1024 * 1024, 85 * 1024 * 1024],
          firstUseWindowSpikes: [
            { decodes: 4, totalMs: 65.5, maxMs: 42.0, over33: 1, over100: 0, errors: 0 },
            { decodes: 3, totalMs: 240.0, maxMs: 185.2, over33: 2, over100: 1, errors: 0 }
          ]
        }) + extraFinalPhase,
        'utf8'
      );

      const summary = await summarizeSession(sessionPath);
      assert.equal(summary.header.timeline.alignment.status, 'qpc_aligned');
      // 2 deduplicated probe/phase pairs + 1 standalone shutdown phase-profile = 3 samples!
      assert.equal(summary.resources.projectorBitmaps.samples, 3);
      assert.equal(summary.resources.projectorBitmaps.decodedBitmapMiB.peak, 95);
      assert.equal(summary.resources.projectorBitmaps.firstUseDecode.decodes, 10);
      assert.equal(summary.resources.projectorBitmaps.firstUseDecode.over100, 2);

      // Directory mode sanity
      const dirSummary = await summarizeSession(tmpDir);
      assert.equal(dirSummary.header.runId, runId);
      assert.equal(dirSummary.header.timeline.alignment.qpcAligned, true);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('packager_tail_gap & compositor worldGapAvailable', () => {
  it('handles packager_tail_gap cleanly without false writeSeqGaps and respects worldGapAvailable false vs true', async () => {
    const runId = '11112222333344445555666677778888';
    const { lines } = makeBaseSessionLines(runId);
    lines.push('{"event":"packager_tail_gap","truncatedBytes":2097152}');
    lines.push(
      makeEnv('compositor_timing', 5000, 1500, runId, {
        compositorRoute: 'wgc', scene: 1, ready: true, advancing: true,
        received: 150, presented: 150, superseded: 0, cpuReadbacks: 0,
        width: 1024, height: 576, outputWidth: 1600, outputHeight: 900,
        count: 60, intervalCount: 59, freshCount: 59,
        intervalP50Ms: 16.6, intervalP95Ms: 33.2, intervalP99Ms: 34.0, intervalMaxMs: 35.1,
        submitP95Ms: 1.2, presentP95Ms: 0.9, freshAgeP95Ms: 8.1,
        lastPresentAgeMs: 12.0, sourceFrameAgeMs: 10.0,
        worldGapAvailable: false,
        freshWorldFrames: null, repeatPresents: null,
        longestNoNewWorldMs: null, sessionLongestNoNewWorldMs: null, currentNoNewWorldMs: null,
        noNewWorldOver67: null, noNewWorldOver100: null, noNewWorldOver250: null, excess67MsTotal: null,
        rasterUploads: 10, rasterUploadedBytes: 40960, physicalScanoutVerified: false,
        hudCostEffective: false, presentationDiag: null
      })
    );

    const sumFalse = buildSummary(await parseSessionText(lines.join('\n')));
    assert.equal(sumFalse.header.integrity.malformedLines, 0);
    assert.equal(sumFalse.header.integrity.writeSeqGaps, 0);
    assert.equal(sumFalse.header.integrity.packagerTailGapCount, 1);
    assert.equal(sumFalse.header.integrity.packagerTailGapBytes, 2097152);
    assert.equal(sumFalse.pacing.compositor.worldGap.worldGapAvailable, false);
    assert.equal(sumFalse.pacing.compositor.worldGap.longestNoNewWorldMs, null);

    const runIdTrue = 'bbbb0000bbbb0000bbbb0000bbbb0000';
    const { lines: linesT, nextSeq: seqT } = makeBaseSessionLines(runIdTrue);
    linesT.push(
      makeEnv('compositor_timing', 6000, seqT(), runIdTrue, {
        compositorRoute: 'wgc', scene: 1, ready: true, advancing: true,
        received: 210, presented: 210, superseded: 2, cpuReadbacks: 0,
        width: 1024, height: 576, outputWidth: 1600, outputHeight: 900,
        count: 60, intervalCount: 59, freshCount: 58,
        intervalP50Ms: 16.7, intervalP95Ms: 33.3, intervalP99Ms: 265.0, intervalMaxMs: 280.0,
        submitP95Ms: 1.6, presentP95Ms: 1.2, freshAgeP95Ms: 14.0,
        lastPresentAgeMs: 6.0, sourceFrameAgeMs: 9.0,
        worldGapAvailable: true, freshWorldFrames: 113, repeatPresents: 7,
        longestNoNewWorldMs: 285.6, sessionLongestNoNewWorldMs: 285.6, currentNoNewWorldMs: 20.0,
        noNewWorldOver67: 5, noNewWorldOver100: 2, noNewWorldOver250: 1, excess67MsTotal: 311.3,
        rasterUploads: 14, rasterUploadedBytes: 98304, physicalScanoutVerified: false,
        hudCostEffective: false, presentationDiag: null
      })
    );
    const sumTrue = buildSummary(await parseSessionText(linesT.join('\n')));
    assert.equal(sumTrue.pacing.compositor.worldGap.worldGapAvailable, true);
    assert.equal(sumTrue.pacing.compositor.worldGap.sessionLongestNoNewWorldMs, 285.6);
    assert.equal(sumTrue.pacing.compositor.worldGap.excess67MsTotal, 311.3);
  });
});

describe('B01: AS2 v3 6-bucket worst-frame strict contract', () => {
  it('preserves as2GameFrame, enforces exact sum === maxFrameMs, rejects partial breakdowns from v3 stats, and does not invent frameDomain', async () => {
    const runId = 'cccc1111cccc1111cccc1111cccc1111';
    const { lines, nextSeq } = makeBaseSessionLines(runId);

    // #1: Canonical frozen Wave 2 short names + as2GameFrame, exact sum 210 === 210
    lines.push(
      makeEnv('render_sample', 5000, nextSeq(), runId, {
        scene: 22, seq: 10, fps: 14.2, frames: 7, durationMs: 500,
        longFrames: 2, maxFrameMs: 210, quality: 'LOW', renderTier: 1,
        command: 2, admitted: true, gate: 'ready', recoveryMs: 0,
        as2Breakdown: {
          as2GameFrame: 4201,
          as2TimerMs: 51200,
          taskMs: 12,
          unitsNavMs: 130,
          sceneWaveMs: 18,
          betweenMs: 4,
          fxFlushMs: 16,
          renderIdleMs: 30
        }
      })
    );
    // #2: 1ms discrepancy (sum=99 vs maxFrameMs=100) MUST fail exact sum check!
    lines.push(
      makeEnv('render_sample', 6000, nextSeq(), runId, {
        scene: 22, seq: 11, fps: 21.0, frames: 11, durationMs: 520,
        longFrames: 1, maxFrameMs: 100, quality: 'LOW', renderTier: 1,
        command: 2, admitted: true, gate: 'ready', recoveryMs: 0,
        as2Breakdown: {
          as2GameFrame: 4212,
          as2TimerMs: 51720,
          worstTaskMs: 10,
          worstUnitsNavMs: 20,
          worstSceneWaveMs: 5,
          worstBetweenMs: 5,
          worstFxFlushMs: 10,
          worstRenderIdleMs: 49
        }
      })
    );
    // #3: Incomplete partial breakdown (only 2 buckets) MUST NOT count in samplesWithBreakdown!
    lines.push(
      makeEnv('render_sample', 7000, nextSeq(), runId, {
        scene: 22, seq: 12, fps: 24.0, frames: 12, durationMs: 500,
        longFrames: 0, maxFrameMs: 80, quality: 'LOW', renderTier: 1,
        command: 2, admitted: true, gate: 'ready', recoveryMs: 0,
        as2Breakdown: { taskMs: 15, unitsNavMs: 25 }
      })
    );

    const summary = buildSummary(await parseSessionText(lines.join('\n')));
    const top = summary.pacing.render.topWorstFrames;
    assert.equal(top[0].as2Breakdown.valid, true);
    assert.equal(top[0].as2Breakdown.complete, true);
    assert.equal(top[0].as2Breakdown.as2GameFrame, 4201);
    assert.equal(top[0].as2Breakdown.frameDomain, null); // never fabricated
    assert.equal(top[0].as2Breakdown.dominantBucket, 'unitsNav');
    assert.equal(top[0].as2Breakdown.sumMatchesMaxFrame, true);

    assert.equal(top[1].as2Breakdown.complete, true);
    assert.equal(top[1].as2Breakdown.sumMatchesMaxFrame, false); // 99 !== 100 rejected!
    assert.equal(top[1].as2Breakdown.valid, false);

    assert.equal(top[2].as2Breakdown.complete, false);
    assert.equal(top[2].as2Breakdown.missingBuckets.length, 4);

    assert.equal(summary.pacing.render.as2V3.samplesWithBreakdown, 2); // excludes incomplete #3
    assert.equal(summary.pacing.render.as2V3.validBreakdowns, 1);
    assert.equal(summary.pacing.render.as2V3.incompleteBreakdowns, 1);
    assert.equal(summary.pacing.render.as2V3.sumMismatches, 1);
    // B01 (#107): sum-mismatched #2 (renderIdle=49) MUST NOT contaminate dominantBucketCounts or bucketP95Ms!
    assert.equal(summary.pacing.render.as2V3.dominantBucketCounts.unitsNav, 1);
    assert.equal(summary.pacing.render.as2V3.dominantBucketCounts.renderIdle, undefined);
    assert.equal(summary.pacing.render.as2V3.bucketP95Ms.renderIdle, 30);

    const text = formatSummaryText(summary);
    assert.match(text, /AS2v3\[task=12 nav=130 wave=18 btw=4 fx=16 idle=30 dom=unitsNav\]/);
    assert.match(text, /SUM_MISMATCH!/);
    assert.match(text, /INCOMPLETE missing=/);
  });
});

describe('swf2es frame-source qualification', () => {
  function fixture(id, gpu, root = false, patch = {}) {
    const runId = id.repeat(32);
    const route = gpu ? 'gpu_world' : 'wgc';
    const { lines, nextSeq } = makeBaseSessionLines(runId, { backendMode: 'swf2es-0.1.75', compositorRoute: route });
    lines[1] = JSON.stringify({ ...JSON.parse(lines[1]), gpuRoot: root, ...patch.header });
    lines.push(makeEnv('render_sample', 4000, nextSeq(), runId, {
      scene: 3, durationMs: 500, frames: 15, fps: 30, maxFrameMs: 34, longFrames: 0,
      quality: 'MEDIUM', renderTier: 0, admitted: true, gate: 'ready', ...patch.render
    }));
    lines.push(makeEnv('render_schedule_presented', 4000, nextSeq(), runId, {
      sourceWidth: 1024, sourceHeight: 576
    }));
    const sample = {
      compositorRoute: route, scene: 3, ready: true, advancing: true, sourceMode: gpu ? 6 : 0, gapRoute: gpu ? 2 : 0,
      wgcSessionAttempts: gpu ? 0 : 1, wgcFrames: gpu ? 0 : 32, wgcConsumed: gpu ? 0 : 30,
      gpuFrames: gpu ? 31 : 0, gpuConsumed: gpu ? 30 : 0, gpuDiscarded: gpu ? 1 : 0,
      sourceFailures: 0, sourceFallbacks: 0, sourceGeneration: gpu ? 1 : 0, sourceSequence: gpu ? 31 : 0,
      casEnabled: true, casSharpness: 0.25, casStage: 0, feedbackEnabled: false,
      width: 1024, height: 576, outputWidth: 1600, outputHeight: 900, freshWorldFrames: 30,
      worldGapAvailable: true, presented: 30, ...patch.timing
    };
    lines.push(makeEnv('compositor_timing', 5000, nextSeq(), runId, sample));
    if (patch.extraTiming) lines.push(makeEnv('compositor_timing', 5500, nextSeq(), runId, { ...sample, ...patch.extraTiming }));
    lines.push(makeEnv('flight_recorder_dump', 5501, nextSeq(), runId, {
      entries: [[5200, 3, 3, 31, 36, 0, patch.flags ?? (gpu ? 14 : 6)]], entryCount: 1
    }));
    lines.push(makeEnv('session_end', 60100, nextSeq(), runId, {
      reason: 'shutdown', truncated: false, droppedAfterCap: 0,
      drops: { normalOverflow: 0, priorityOverflow: 0, closingDropped: 0, serializeFailed: 0 }
    }));
    const log = makeProjectorLog({ runId, route: gpu ? 'gpu-world' : 'wgc', ...patch.projector })
      .split('\n').map(line => {
        if (line.includes('Git host route=') && patch.host) return line.replace(/route=.+$/, 'route=' + patch.host);
        const at = line.indexOf('{');
        if (at === -1) return line;
        const record = JSON.parse(line.slice(at));
        if (record.type === 'dev-settings') Object.assign(record, gpu ? {gpuWorld: true} : {}, root ? {gpuRoot: true} : {}, patch.settings);
        if (record.type === 'profile-anchor') Object.assign(record, {gpuRoot: root}, patch.anchor);
        if (record.type === 'probe') Object.assign(record, {texture: gpu}, patch.probe, record.final ? patch.finalProbe : patch.firstProbe);
        return line.slice(0, at) + JSON.stringify(record);
      }).join('\n');
    return { session: lines.join('\n'), log };
  }

  async function arm(...args) {
    const { session, log } = fixture(...args);
    return buildSummary(await parseSessionText(session), await parseProjectorText(log));
  }

  it('proves each actual player version and rejects mixed WGC and GPU sessions', async () => {
    const old = '0.1.75', current = '0.1.78';
    async function versioned(id, gpu, pin, host=pin, page=pin, start=pin, decode=false) {
      const patch = {
        header:{backendMode:'swf2es-'+pin},
        projector:decode ? {imageDecoding:'first-use',imagesAtUse:true} : {},
        settings:page==='absent' ? {} : {playerVersion:page}
      };
      const {session,log}=fixture(id,gpu,gpu,patch);
      const startLine = start==='absent' ? '' : '\n'+isoAt(300)+' '+JSON.stringify({
        type:'log',message:'swf2es '+start+' started 1024x576 fps=30 WebGL2 audio=true'
      });
      const text = log.replace('swf2es-0.1.75 Git','swf2es-'+host+' Git').replace('player-ready','player-ready'+startLine);
      return buildSummary(await parseSessionText(session),await parseProjectorText(text));
    }
    const pair = {frameSource:true};
    for (const pin of [old,current]) {
      const wgc=await versioned('a',false,pin), gpu=await versioned('b',true,pin);
      const accepted=buildComparison(wgc,gpu,pair);
      assert.equal(accepted.strictValid,true,JSON.stringify(accepted.issues));
      assert.deepEqual(gpu.header.frameSource.playerVersions,{hosts:[pin],starts:[pin],settings:[pin]});
      assert.ok(formatSummaryText(gpu).includes('main player='+pin));
      const other=pin===old ? current : old;
      assert.equal(buildComparison(wgc,await versioned('b',true,other),pair).strictValid,false);
      for (const args of [[other,pin,pin],[pin,other,pin],[pin,pin,other],[pin,null,pin],[pin,75,pin]]) {
        const bad=await versioned('b',true,pin,...args);
        assert.match(buildComparison(wgc,bad,pair).issues.join(' '),/version|playerVersion/);
        const sameRoute=await versioned('b',false,pin,...args,true);
        assert.equal(buildComparison(wgc,sameRoute).strictValid,false);
      }
      assert.equal(buildComparison(wgc,await versioned('b',true,pin,pin,pin,'absent'),pair).strictValid,true);
      assert.equal(buildComparison(wgc,await versioned('b',true,pin,pin,'absent','absent'),pair).strictValid,pin===old);
      assert.equal(buildComparison(wgc,await versioned('b',false,pin,pin,pin,pin,true)).strictValid,true);
    }
    assert.equal(buildComparison(await versioned('a',false,'0.1.79'),await versioned('b',true,'0.1.79'),pair).strictValid,false);
  });

  function controls(root, overrides = {}) {
    const header = {
      rootPace: root ? 'prearm' : 'legacy', gpuPacing: root ? 'arrival' : 'off',
      paceStats: true, rootController: root ? 'active' : 'default', ...overrides
    };
    const settings = {
      rootPace: header.rootPace === 'legacy' ? undefined : header.rootPace,
      paceStats: header.paceStats || undefined, rootController: header.rootController
    };
    return { header, settings };
  }

  it('pacing: retains historical records and rejects changes on the same source', async () => {
    const decode = {imageDecoding:'first-use', imagesAtUse:true};
    const hidden = patch => arm('b', true, true, {...patch, projector:decode});
    const old = await arm('a', true, true);
    assert.equal(buildComparison(old, await hidden({})).strictValid, true);
    assert.match(formatSummaryText(old), /rootPace=unreported/);
    const first = controls(true, {rootPace:'deadline', rootController:undefined});
    assert.equal(buildComparison(await arm('a', true, true, first), await hidden(first)).strictValid, true);
    const current = await arm('a', true, true, controls(true));
    assert.equal(buildComparison(current, await hidden(controls(true))).strictValid, true);
    for (const [key, value] of Object.entries({
      rootPace:'deadline', gpuPacing:'baseline', paceStats:false, rootController:'default'
    })) {
      const result = buildComparison(current, await hidden(controls(true, {[key]:value})));
      assert.equal(result.verdict, 'INVALID');
      assert.ok(result.issues.includes('pacing control mismatch: ' + key));
    }
    assert.equal(buildComparison(current, await hidden({})).verdict, 'INVALID');
  });

  it('pacing: permits explicit WGC comparisons in either order and reports all changed root controls', async () => {
    const wgc = await arm('a', false, false, controls(false));
    const root = await arm('b', true, true, controls(true));
    for (const pair of [[wgc,root],[root,wgc]]) {
      const result = buildComparison(...pair, {frameSource:true});
      assert.equal(result.strictValid, true, JSON.stringify(result.issues));
      assert.deepEqual(result.frameSourceComparison.changedControls, ['rootPace','gpuPacing','rootController']);
      assert.match(formatComparisonText(result), /rootPace=prearm gpuPacing=arrival paceStats=true rootController=active/);
      assert.equal(result.armA.rootController, pair[0].header.rootController);
    }
    const lean = await arm('b', true, true, controls(true, {paceStats:false}));
    assert.match(buildComparison(wgc,lean,{frameSource:true}).issues.join(' '), /pacing control mismatch: paceStats/);
    const oldProducer = await arm('b', true, true, controls(true, {rootController:undefined}));
    assert.equal(buildComparison(wgc,oldProducer,{frameSource:true}).strictValid,true);
    const overlap = await arm('b', true, true, controls(true, {rootPace:'overlap'}));
    assert.equal(buildComparison(wgc,overlap,{frameSource:true}).strictValid,true);
    assert.ok(buildComparison(root,overlap).issues.includes('pacing control mismatch: rootPace'));
  });

  it('pacing: rejects malformed, partial, inconsistent, non-root or contradictory records', async () => {
    const wgc = await arm('a', false, false, controls(false));
    for (const [key, value] of Object.entries({
      rootPace:'untrusted-path', gpuPacing:null, paceStats:'true', rootController:'unknown'
    })) {
      const broken = await arm('b', true, true, controls(true,{[key]:value}));
      const result = buildComparison(wgc,broken,{frameSource:true});
      assert.match(result.issues.join(' '), /invalid pacing control/);
      assert.doesNotMatch(formatComparisonText(result), /untrusted-path/);
    }
    const partial = await arm('b',true,true,controls(true,{gpuPacing:undefined}));
    assert.match(buildComparison(wgc,partial,{frameSource:true}).issues.join(' '), /partial session_header/);
    for (const settings of [{rootController:'default'}, {rootController:undefined}, {rootPace:'deadline'}, {paceStats:false}]) {
      const pair = controls(true);
      Object.assign(pair.settings,settings);
      const bad = await arm('b',true,true,pair);
      assert.match(buildComparison(wgc,bad,{frameSource:true}).issues.join(' '), /dev-settings\./);
    }
    for (const [gpu,root] of [[true,false],[false,false]]) {
      const bad = await arm('b',gpu,root,controls(true));
      assert.match(bad.header.frameSource.pacingIssues.join(' '), /non-root/);
    }
  });

  it('pacing: checks native records against header modes without retaining every row', async () => {
    const { session, log } = fixture('b',true,true,controls(true));
    const lines = session.split('\n');
    const end = JSON.parse(lines.pop());
    for (const [mode,flags,valid] of [['arrival',33,true],['arrival',1,false],['baseline',1,false]]) {
      const batch = {...end,event:'gpu_pacing',tMs:5600,mode,samples:[[1,2,3,flags,...Array(12).fill(0)]]};
      const text = [...lines,JSON.stringify(batch),JSON.stringify({...end, writeSeq:end.writeSeq+1})].join('\n');
      const out = buildSummary(await parseSessionText(text),await parseProjectorText(log));
      assert.equal(out.header.frameSource.nativePacing.batches,1);
      assert.equal(out.header.frameSource.pacingIssues.length===0,valid);
    }
  });

  it('requires explicit WGC ↔ GPU, decodes the host and flight route, and labels a simultaneous topology change', async () => {
    const wgc = await arm('a', false);
    for (const root of [false, true]) {
      const gpu = await arm('b', true, root);
      assert.equal(gpu.header.projectorRoute, 'gpu-world');
      assert.deepEqual(gpu.header.frameSource.flightRoutes, ['gpu_world']);
      assert.equal(buildComparison(wgc, gpu).verdict, 'INVALID');
      for (const pair of [[wgc, gpu], [gpu, wgc]]) {
        const result = buildComparison(...pair, { frameSource: true });
        assert.equal(result.verdict, 'VALID', JSON.stringify([result.issues, result.warnings]));
        assert.equal(result.experimentKind, 'SWF2ES_FRAME_SOURCE');
        assert.equal(result.frameSourceComparison.includesTopologyChange, root);
        if (root) assert.match(formatComparisonText(result), /hidden GPU root/);
      }
    }
    assert.equal(buildComparison(wgc, await arm('c', false), {frameSource: true}).verdict, 'INVALID');
    const visible = await arm('a', true);
    const hidden = await arm('b', true, true, {projector: {imageDecoding: 'first-use', imagesAtUse: true}});
    assert.match(buildComparison(visible, hidden).issues.join(' '), /gpuRoot topology mismatch/);
    assert.equal(buildComparison(await arm('c', true, true), hidden).verdict, 'VALID');
  });

  it('rejects contradictory routing, hidden capture, absent counters and unrelated changes', async () => {
    const wgc = await arm('a', false);
    const cases = [
      { header: { backendMode: 'fp20' } }, { header: { compositorRoute: 'wgc' } },
      { header: { gpuRoot: undefined } }, { header: { gpuRoot: true } },
      { header: { directVisualCombatFxSuppressed: true } }, { header: { profileDeepRequested: true } },
      { anchor: { route: 'wgc' } }, { anchor: { gpuRoot: true } }, { host: 'wgc' },
      { settings: { gpuWorld: undefined } }, { settings: { gpuRoot: 'false' } }, { settings: { visual: true } },
      { settings: { imagesAtUse: true, imageDecoding: 'first-use' } },
      { timing: { wgcSessionAttempts: 1 } }, { timing: { wgcConsumed: 1 } }, { timing: { wgcFrames: 1 } },
      { timing: { gpuConsumed: 0 } }, { timing: { sourceMode: 5 } }, { timing: { gapRoute: 0 } },
      { timing: { sourceFailures: null } }, { timing: { sourceFailures: '0' } },
      { timing: { sourceFallbacks: 1 } }, { timing: { freshWorldFrames: 0 } },
      { timing: { outputHeight: 720 } }, { timing: { casSharpness: 0.1 } }, { timing: { feedbackEnabled: true } },
      { extraTiming: { ready: false, wgcSessionAttempts: 1 } }, { extraTiming: { compositorRoute: 'visual_only' } },
      { flags: 7 }, { flags: 15 }, { render: { quality: 'LOW' } }, { render: { renderTier: 1 } },
      { probe: { texture: false } }, { probe: { requestedSamples: 4 } }, { probe: { bufferHeight: 300 } },
      { probe: { interpolationEnabled: true } }, { projector: { includeAnchor: false } }
    ];
    for (const patch of cases) {
      const cmp = buildComparison(wgc, await arm('b', true, false, patch), {frameSource: true});
      assert.equal(cmp.verdict, 'INVALID', JSON.stringify(patch));
    }
    const gpu = await arm('b', true);
    for (const timing of [{ gpuFrames: 1 }, { wgcSessionAttempts: 0 }, { wgcConsumed: 0 }]) {
      assert.equal(buildComparison(await arm('a', false, false, { timing }), gpu, { frameSource: true }).verdict, 'INVALID');
    }
  });

  it('keeps an unresolved world-frame gap visible even after a clean shutdown and zero recorded faults', async () => {
    const wgc = await arm('a', false);
    const timing = {currentNoNewWorldMs: 9151.123, advancing: false};
    const gpu = await arm('b', true, true, {timing});
    const tail = gpu.header.frameSource.tail;
    assert.equal(tail.unresolved, true);
    assert.equal(tail.unobservedTailMs, 55100);
    assert.equal(tail.lastCurrentNoNewWorldMs, 9151.123);
    assert.equal(gpu.header.frameSource.peakCounters.sourceFailures, 0);
    assert.match(formatSummaryText(gpu), /unresolved world-frame gap.*9151.123.*55100/);
    const compare = armB => buildComparison(wgc, armB, {frameSource: true});
    const result = compare(gpu);
    assert.equal(result.verdict, 'WARN');
    assert.equal(result.strictValid, false);
    assert.match(result.warnings.join(' '), /Arm B: unresolved world-frame gap/);
    for (const extraTiming of [
      {currentNoNewWorldMs: 0, presented: 60, repeatPresents: 30},
      {currentNoNewWorldMs: null, worldGapAvailable: false, ready: false},
      {currentNoNewWorldMs: 0, ready: false, freshWorldFrames: 31}
    ]) {
      const stale = await arm('b', true, true, {timing: {currentNoNewWorldMs: 2000}, extraTiming});
      assert.equal(compare(stale).verdict, 'WARN');
    }
    const recovered = await arm('b', true, true, {timing, extraTiming: {
      currentNoNewWorldMs: 5, freshWorldFrames: 31, gpuConsumed: 31, gpuFrames: 32
    }});
    assert.equal(compare(recovered).verdict, 'VALID');
    assert.equal(compare(await arm('b', true, true, {timing: {currentNoNewWorldMs: 1999.9}})).verdict, 'VALID');
  });

  it('passes the opt-in through the CLI, with normal strict exit codes', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cf7-frame-source-'));
    try {
      const files = [];
      for (const [id, gpu] of [['a', false], ['b', true]]) {
        const {session, log} = fixture(id, gpu, gpu);
        const core = path.join(dir, id + '.jsonl');
        await fs.writeFile(core, session);
        await fs.writeFile(path.join(dir, 'projector-' + (gpu ? 2 : 1) + '.log'), log);
        files.push(core);
      }
      const io = {out() {}, err() {}};
      const args = ['compare', ...files, '--strict', '--json'];
      assert.equal(await runCli(args, io), 2);
      assert.equal(await runCli([...args, '--frame-source'], io), 0);
      await fs.writeFile(files[1], fixture('b', true, true, {timing: {currentNoNewWorldMs: 2000}}).session);
      assert.equal(await runCli([...args, '--frame-source'], io), 2);
      assert.equal(await runCli(['summarize', files[0], '--frame-source'], io), 1);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('separates prewarm only with aligned receipts and keeps hidden GPU gameplay probes', async () => {
    const firstProbe = {bufferWidth: 800, bufferHeight: 450, quality: 'HIGH', requestedSamples: 4};
    const wgc = await arm('a', false);
    const hidden = await arm('b', true, true, {probe: {visible: false}, firstProbe});
    const evidence = hidden.header.frameSource;
    assert.equal(evidence.warmup.probes, 1);
    assert.deepEqual(evidence.warmup.buffers, ['800x450']);
    assert.deepEqual(evidence.projectorBuffers, ['1024x576']);
    assert.equal(evidence.activeProbes, 1);
    assert.deepEqual(hidden.pacing.projectorPhaseProfile.buffers, ['1024x576', '800x450']);
    const compare = gpu => buildComparison(wgc, gpu, {frameSource: true});
    assert.equal(compare(hidden).verdict, 'VALID');
    const changed = await arm('b', true, true, {finalProbe: firstProbe});
    assert.equal(compare(changed).verdict, 'INVALID');
    const prewarmOnly = await arm('b', true, true, {projector: {decodedBitmapBytesSeries: [1]}});
    assert.equal(compare(prewarmOnly).verdict, 'INVALID');
    const uncertain = await arm('b', true, true, {firstProbe, projector: {anchorDriftMs: 501}});
    assert.equal(uncertain.header.frameSource.warmup.probes, 0);
    assert.equal(compare(uncertain).verdict, 'INVALID');
    const wrongRoute = await arm('b', true, true, {firstProbe: {...firstProbe, texture: false}});
    assert.equal(compare(wrongRoute).verdict, 'INVALID');
  });

  it('checks known publisher and hidden-window evidence without treating publication as presentation', async () => {
    const wgc = await arm('a', false);
    const {session, log} = fixture('b', true, true);
    const compare = async suffix => {
      const probe = await parseProjectorText(log + '\n' + isoAt(60050) + ' ' + suffix + '\n');
      const gpu = buildSummary(await parseSessionText(session), probe);
      return buildComparison(wgc, gpu, {frameSource: true});
    };
    const publish = 'event=dev_gpu_world state=retired hr=0x00000000 adapter=56914 format=28 received=38 published=37 dropped=1 replaced=6';
    const gpu = await compare(publish);
    assert.equal(gpu.verdict, 'VALID');
    assert.equal(gpu.armB.frameSource.producerLast.published, 37);
    assert.equal(gpu.armB.frameSource.peakCounters.gpuConsumed, 30);
    assert.equal((await compare(publish.replace('format=28', 'format=103'))).verdict, 'INVALID');
    assert.equal((await compare('event=dev_gpu_root state=created visible=True parent=0')).verdict, 'INVALID');
    assert.equal((await compare('event=dev_gpu_root state=retiring visible=False parent=0')).verdict, 'VALID');
  });
});

describe('B02 + B03: Strict #609 A/B compare validation & deltas', () => {
  async function buildArm({
    runId,
    imageDecoding = 'load',
    imagesAtUse = false,
    includeHeader = true,
    includeReadyRender = true,
    includeDevSettings = true,
    devSettingsRunId = undefined,
    extraDevSettings = [],
    buildIdentity = 'a'.repeat(64),
    payloadClosureHash = 'b'.repeat(64),
    compositorRoute = 'wgc',
    directVisualCombatFxSuppressed = false,
    anchorQpcOrigin = QPC_ORIGIN,
    playerPrivMiB = 900,
    maxFrameMs = 150,
    longestNoNewWorldMs = 180,
    decodedBitmapMiB = 441,
    firstUseOver33 = 0,
    firstUseOver100 = 0,
    editSession = null,
    attachProjector = true
  }) {
    const { lines, nextSeq } = makeBaseSessionLines(runId, {
      includeHeader,
      buildIdentity,
      payloadClosureHash,
      compositorRoute,
      directVisualCombatFxSuppressed
    });
    if (includeReadyRender) {
      lines.push(
        makeEnv('render_sample', 5000, nextSeq(), runId, {
          scene: 1, seq: 1, fps: 26.0, frames: 26, durationMs: 1000,
          longFrames: maxFrameMs > 100 ? 1 : 0, maxFrameMs, quality: 'MEDIUM', renderTier: 0,
          command: 1, admitted: true, gate: 'ready', recoveryMs: 0, as2Breakdown: null
        })
      );
    }
    lines.push(
      makeEnv('compositor_timing', 5000, nextSeq(), runId, {
        compositorRoute, scene: 1, ready: true, advancing: true,
        received: 60, presented: 60, superseded: 0, cpuReadbacks: 0,
        width: 1024, height: 576, outputWidth: 1600, outputHeight: 900,
        count: 60, intervalCount: 59, freshCount: 59,
        intervalP50Ms: 16.7, intervalP95Ms: 33.4, intervalP99Ms: 90.0, intervalMaxMs: longestNoNewWorldMs,
        submitP95Ms: 1.5, presentP95Ms: 1.0, freshAgeP95Ms: 10.0,
        lastPresentAgeMs: 5.0, sourceFrameAgeMs: 8.0,
        worldGapAvailable: true, freshWorldFrames: 59, repeatPresents: 1,
        longestNoNewWorldMs, sessionLongestNoNewWorldMs: longestNoNewWorldMs,
        currentNoNewWorldMs: 16.0, noNewWorldOver67: 2, noNewWorldOver100: 1,
        noNewWorldOver250: 0, excess67MsTotal: 120.0,
        rasterUploads: 5, rasterUploadedBytes: 10240, physicalScanoutVerified: false,
        hudCostEffective: false, presentationDiag: null
      })
    );
    lines.push(
      makeEnv('process_resources', 5000, nextSeq(), runId, {
        system: {
          availPhysBytes: 1000 * 1024 * 1024, totalPhysBytes: 8192 * 1024 * 1024,
          commitTotalBytes: 12000 * 1024 * 1024, commitLimitBytes: 15500 * 1024 * 1024
        },
        clr: { gcGen0: 5, gcGen1: 1, gcGen2: 0, gcHeapBytes: 32 * 1024 * 1024, gcPauseMs: 2.0, threadPoolThreads: 6, threadPoolPending: 0 },
        processes: [
          { role: 'core', image: 'CRAZYFLASHER7MercenaryEmpire.Core.exe', pid: 4242, ppid: 1, is64Bit: true, wsBytes: 100 * 1024 * 1024, privateBytes: 100 * 1024 * 1024, handleCount: 400, gdiHandles: 30, userHandles: 20, pageFaultsTotal: 100, pageFaultsDelta: 5, cpuPct: 3 },
          { role: 'player', image: 'CF7.Swf2Es.Dev.exe', pid: 9001, ppid: 4242, is64Bit: true, wsBytes: playerPrivMiB * 1024 * 1024, privateBytes: playerPrivMiB * 1024 * 1024, handleCount: 300, gdiHandles: 15, userHandles: 10, pageFaultsTotal: 500, pageFaultsDelta: 20, cpuPct: 15 }
        ],
        totals: { count: 2, wsBytes: (100 + playerPrivMiB) * 1024 * 1024, privateBytes: (100 + playerPrivMiB) * 1024 * 1024, handleCount: 700, gdiHandles: 45, userHandles: 30, pageFaultsDelta: 25, cpuPct: 18 }
      })
    );

    lines.push(makeEnv('session_end', 60100, nextSeq(), runId, {
      reason: 'shutdown', truncated: false, droppedAfterCap: 0,
      drops: { normalOverflow: 0, priorityOverflow: 0, closingDropped: 0, serializeFailed: 0 }
    }));
    editSession?.(lines);
    const session = await parseSessionText(lines.join('\n'));
    const proj = attachProjector
      ? await parseProjectorText(
          makeProjectorLog({
            runId,
            devSettingsRunId,
            extraDevSettings,
            anchorQpcOrigin,
            route: compositorRoute === 'visual_only' ? 'visual-hud' : 'wgc',
            imageDecoding,
            imagesAtUse,
            includeDevSettings,
            decodedBitmapBytesSeries: [decodedBitmapMiB * 1024 * 1024],
            firstUseWindowSpikes: [
              {
                decodes: firstUseOver33 + firstUseOver100,
                totalMs: firstUseOver33 * 45 + firstUseOver100 * 150,
                maxMs: firstUseOver100 > 0 ? 150 : firstUseOver33 > 0 ? 45 : 0,
                over33: firstUseOver33,
                over100: firstUseOver100,
                errors: 0
              }
            ]
          })
        )
      : null;
    return buildSummary(session, proj);
  }

  function buildTreeArm(processes, treeCoverage) {
    return buildArm({
      runId: 'b'.repeat(32), imageDecoding: 'first-use', imagesAtUse: true,
      editSession(lines) {
        const i = lines.findIndex(line => JSON.parse(line).event === 'process_resources');
        const row = JSON.parse(lines[i]);
        row.processes.push(...processes);
        row.totals.count = row.processes.length;
        row.treeCoverage = treeCoverage;
        lines[i] = JSON.stringify(row);
      }
    });
  }

  it('rejects a linked Windows boot subtree and withholds whole-session process totals', async () => {
    const armA = await buildArm({ runId: 'a'.repeat(32) });
    const contaminated = await buildTreeArm([
      { role: 'child', pid: 1360, ppid: 1240, image: 'SERVICES.EXE' },
      { role: 'child', pid: 1240, ppid: 936, image: 'wininit.exe' },
      { role: 'webview2', pid: 936, ppid: 4242, image: 'msedgewebview2.exe' }
    ]);
    const cmp = buildComparison(armA, contaminated);
    assert.equal(cmp.verdict, 'INVALID');
    assert.equal(cmp.strictValid, false);
    assert.match(cmp.issues.join(' '), /Windows system subtree in 1\/1/);
    assert.equal(cmp.armB.processTreeIntegrity.systemTreeConflictSamples, 1);
    assert.equal(cmp.deltas.memory.totalPrivatePeakMiB.delta, null);
    const tree = contaminated.resources.processTree;
    assert.equal(tree.totals.privateMiB.peak, null);
    assert.equal(tree.totals.wsMiB.peak, null);
    assert.equal(tree.totals.handles.peak, null);
    assert.equal(tree.byRole.child, null);
    assert.equal(tree.byRole.webview2, null);
    assert.equal(tree.byRole.player.privateMiB.peak, 900);
    assert.match(formatSummaryText(contaminated), /process tree totals withheld/);
  });

  it('accepts unrelated names, large fan-out and positively identified exclusions', async () => {
    const armA = await buildArm({ runId: 'a'.repeat(32) });
    const safe = {
      snapshotComplete: true, prunedSystem: 2, prunedSessionMismatch: 4,
      prunedIdentityMismatch: 1, prunedTimeMismatch: 7, prunedUnverified: 0
    };
    const armB = await buildTreeArm(Array.from({ length: 300 }, (_, i) => ({
      role: 'child', pid: 10000 + i, ppid: 4242,
      image: ['wininit.exe', 'services.exe', 'lsass.exe', 'svchost.exe'][i] ?? 'helper.exe'
    })), safe);
    const cmp = buildComparison(armA, armB);
    assert.equal(cmp.verdict, 'VALID', JSON.stringify([cmp.issues, cmp.warnings]));
    assert.equal(cmp.armA.processTreeIntegrity.samplesWithCoverage, 0);
    assert.equal(cmp.armB.processTreeIntegrity.prunedTimeMismatch, 7);
    assert.equal(armB.resources.processTree.totals.maxProcessCount, 302);
    assert.match(formatSummaryText(armB), /prunedSystem=2/);

    const partial = await buildTreeArm([], { ...safe, snapshotComplete: false });
    assert.equal(buildComparison(armA, partial).verdict, 'INVALID');
    assert.equal(partial.resources.processTree.totals.privateMiB.peak, null);
    const malformed = await buildTreeArm([], { ...safe, prunedSystem: -1 });
    assert.equal(buildComparison(armA, malformed).verdict, 'INVALID');
    const uncertain = await buildTreeArm([], { ...safe, prunedUnverified: 1 });
    const warned = buildComparison(armA, uncertain);
    assert.equal(warned.verdict, 'WARN');
    assert.match(warned.warnings.join(' '), /unverified branches/);
  });

  it('passes VALID verdict on matched T2 pair and computes exact deltas', async () => {
    const armA = await buildArm({
      runId: 'a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1',
      imageDecoding: 'load', imagesAtUse: false,
      playerPrivMiB: 900, decodedBitmapMiB: 441, maxFrameMs: 180, longestNoNewWorldMs: 210
    });
    const armB = await buildArm({
      runId: 'b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2',
      imageDecoding: 'first-use', imagesAtUse: true,
      playerPrivMiB: 500, decodedBitmapMiB: 41, maxFrameMs: 90, longestNoNewWorldMs: 110,
      firstUseOver33: 3, firstUseOver100: 1
    });

    const cmp = buildComparison(armA, armB);
    assert.equal(cmp.verdict, 'VALID', JSON.stringify([cmp.issues, cmp.warnings]));
    assert.equal(cmp.strictValid, true);
    assert.equal(armA.resources.projectorBitmaps.finalBitmapProbe, true);
    assert.equal(cmp.valid, true);
    assert.equal(cmp.experimentKind, 'T2_IMAGE_DECODING_LOAD_VS_FIRST_USE');
    assert.equal(cmp.deltas.memory.totalPrivatePeakMiB.delta, -400);
    assert.equal(cmp.deltas.pacing.longestNoNewWorldMaxMs.delta, -100);
    assert.equal(cmp.deltas.firstUseDecode.over33.delta, 3);
    assert.match(formatComparisonText(cmp), /--- Compositor Pacing/);
  });

  it('rejects incomplete or spliced sessions even when metadata and ready samples look valid', async () => {
    const armA = await buildArm({ runId: 'a'.repeat(32) });
    const patch = (index, values) => lines => {
      const n = index < 0 ? lines.length + index : index;
      lines[n] = JSON.stringify({ ...JSON.parse(lines[n]), ...values });
    };
    const cases = [
      [lines => lines.pop(), /missing session_end/],
      [lines => lines.splice(3, 1), /writeSeq gaps=1/],
      [patch(2, { writeSeq: undefined }), /missing\/invalid/],
      [patch(2, { writeSeq: 2 }), /duplicate/],
      [patch(3, { runId: 'c'.repeat(32) }), /invalidEnvelopes=1/],
      [patch(-1, { runId: 'c'.repeat(32) }), /invalidEnvelopes=1/],
      [patch(2, { frames: 0 }), /invalid frame counts/],
      [patch(-1, { drops: undefined }), /loss counters/],
      [patch(-1, { truncated: true }), /file cap/],
      [patch(-1, { droppedAfterCap: 5 }), /file cap/],
      [patch(-1, { drops: { normalOverflow: 1, priorityOverflow: 0, closingDropped: 0, serializeFailed: 0 } }), /writer dropped/],
      [lines => lines.splice(2, 0, '{"event":"packager_tail_gap","truncatedBytes":100}'), /tail-truncated/],
      [lines => lines.push(lines.at(-1)), /boundaryErrors=1/],
      [lines => lines.push('{'), /malformed=1/]
    ];
    for (const [editSession, match] of cases) {
      const armB = await buildArm({ runId: 'b'.repeat(32), imageDecoding: 'first-use', imagesAtUse: true, editSession });
      const cmp = buildComparison(armA, armB);
      assert.equal(cmp.verdict, 'INVALID');
      assert.equal(cmp.valid, false);
      assert.equal(cmp.strictValid, false);
      assert.match(cmp.issues.join(' '), match);
    }
  });

  it('rejects a projector-only packager gap despite clean final stats, full Core and an intact shutdown probe', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'cf7-prof-proj-gap-'));
    try {
      const arms = [];
      for (const [id, atUse] of [['a', false], ['b', true]]) {
        const runId = id.repeat(32);
        const { lines, nextSeq } = makeBaseSessionLines(runId);
        lines.push(makeEnv('render_sample', 5000, nextSeq(), runId, {
          scene: 3, durationMs: 500, frames: 15, maxFrameMs: 39, gate: 'ready', renderTier: 0
        }));
        lines.push(makeEnv('session_end', 60100, nextSeq(), runId, {
          reason: 'shutdown', truncated: false, droppedAfterCap: 0,
          drops: { normalOverflow: 0, priorityOverflow: 0, closingDropped: 0, serializeFailed: 0 }
        }));
        const core = path.join(tmp, id + '.jsonl');
        const proj = path.join(tmp, 'projector-' + id + '.log');
        const sidecar = makeProjectorLog({ runId, imageDecoding: atUse ? 'first-use' : 'load', imagesAtUse: atUse })
          .split('\n').filter(l => !l.includes('"type":"phase-profile"')).join('\n');
        await fs.writeFile(core, lines.join('\n'));
        await fs.writeFile(proj, sidecar);
        arms.push({ core, proj, sidecar });
      }
      const [a, b] = arms;
      async function check(code, verdict) {
        const out = [];
        const result = await runCli(['compare', a.core, b.core, '--projectorA', a.proj, '--projectorB', b.proj, '--strict', '--json'],
          { out: s => out.push(s), err: e => assert.fail(e) });
        const cmp = JSON.parse(out.join(''));
        assert.equal(cmp.verdict, verdict, JSON.stringify([cmp.issues, cmp.warnings]));
        assert.equal(result, code);
        return cmp;
      }
      await check(0, 'VALID');
      const rows = b.sidecar.trim().split('\n');
      const at = rows.findIndex(l => l.includes('"type":"dev-settings"')) + 1;
      assert.ok(at > 0);
      rows.splice(at, 0, ...Array(80).fill('host preamble'), '{"event":"packager_tail_gap","truncatedBytes":9876543210}');
      const clipped = rows.join('\n') + '\n';
      await fs.writeFile(b.proj, clipped);
      const cmp = await check(2, 'INVALID');
      assert.match(cmp.issues.join(' '), /projector tail-truncated.*9876543210/);
      const zip = await inspectDiagnosticZipBuffer(buildTestZip([
        { name: 'meta.json', method: 0, data: '{}' },
        { name: 'logs/perf-sessions/b.jsonl', method: 8, data: await fs.readFile(b.core, 'utf8') },
        { name: 'logs/swf2es-dev/projector-9001.log', method: 8, data: clipped }
      ]), 'diag.zip');
      assert.equal(zip.inventory.projectorLogs[0].packagerTailGaps, 1);
      assert.equal(zip.inventory.projectorLogs[0].packagerTailGapBytes, 9876543210);
      assert.equal(zip.summary.header.integrity.packagerTailGapCount, 0);
      const ig = zip.summary.header.integrity.projector;
      assert.equal(ig.completenessStatus, 'incomplete');
      assert.equal(ig.hasFinalLogStats, true);
      assert.equal(ig.malformedJsonLines, 0);
      assert.equal(zip.summary.resources.projectorBitmaps.finalBitmapProbe, true);
      assert.match(formatSummaryText(zip.summary), /tailGaps=1  omittedBytes=9876543210/);
      await fs.writeFile(b.proj, clipped.replace(',"truncatedBytes":9876543210', ''));
      assert.match((await check(2, 'INVALID')).issues.join(' '), /omittedBytes=unknown/);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  it('reports scene-local ready frames and warns on different durations even for identical dynamic tiers', async () => {
    const arm = (id, durationMs) => buildArm({
      runId: id.repeat(32), imagesAtUse: id === 'b', imageDecoding: id === 'b' ? 'first-use' : 'load',
      editSession(lines) {
        const sample = JSON.parse(lines[2]);
        const rows = lines.map(l => JSON.parse(l));
        rows.splice(3, 0,
          { ...sample, scene: 2, frames: 15, durationMs: 500 },
          { ...sample, scene: 2, frames: 60, durationMs, renderTier: 1 },
          { ...sample, scene: 2, frames: 100, durationMs: 6000, gate: 'paused' });
        lines.splice(0, lines.length, ...rows.map((r, i) => JSON.stringify({ ...r, writeSeq: i + 1 })));
      }
    });
    const cmp = buildComparison(await arm('a', 3000), await arm('b', 6000));
    assert.equal(cmp.verdict, 'WARN');
    assert.equal(cmp.strictValid, false);
    assert.equal(cmp.armA.readyByScene.length, 2);
    const scene = cmp.armA.readyByScene[1];
    assert.equal(scene.scene, 2);
    assert.equal(scene.frames, 75);
    assert.equal(scene.durationMs, 3500);
    assert.equal(scene.weightedFps, 21.43);
    assert.deepEqual({ ...scene.tierDurationMs }, { 0: 500, 1: 3000 });
    assert.match(cmp.warnings.join(' '), /render tier changed/);
    assert.match(formatComparisonText(cmp), /scene=2: ready duration differs/);
  });

  it('warns on the same dynamic resolution set and reports measured receipt times, independent of AS2 tier', async () => {
    const arm = (id, delay) => buildArm({
      runId: id.repeat(32), imagesAtUse: id === 'b', imageDecoding: id === 'b' ? 'first-use' : 'load',
      editSession(lines) {
        const rows = lines.map(l => JSON.parse(l));
        const shown = (tMs, sourceWidth, sourceHeight) => ({ ...rows[2], event: 'render_schedule_presented',
          tMs, sourceWidth, sourceHeight });
        rows.splice(-1, 0, shown(1000, 1600, 900), shown(2000, 1360, 765), shown(2000 + delay, 1600, 900));
        lines.splice(0, lines.length, ...rows.map((r, i) => JSON.stringify({ ...r, writeSeq: i + 1 })));
      }
    });
    const cmp = buildComparison(await arm('a', 8909), await arm('b', 9810));
    assert.equal(cmp.verdict, 'WARN');
    assert.match(cmp.warnings.join(' '), /dynamic resolution/);
    assert.equal(cmp.armA.resolutionTimeline[1].untilNextChangeMs, 8909);
    assert.equal(cmp.armB.resolutionTimeline[1].untilNextChangeMs, 9810);
    assert.equal(cmp.armB.resolutionTimeline.at(-1).untilNextChangeMs, null);
    assert.match(formatComparisonText(cmp), /1360x765@2000ms/);
  });

  it('FP20 has no projector dependency and strict CLI rejects warnings as well as missing ends', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cf7-prof-fp20-'));
    try {
      const a = path.join(dir, 'a.jsonl'), b = path.join(dir, 'b.jsonl');
      async function write(file, id, durationMs, end = true) {
        const run = id.repeat(32);
        const { lines, nextSeq } = makeBaseSessionLines(run, { backendMode: 'fp20', flashPlayerLeaf: 'Adobe Flash Player 20.exe' });
        lines.push(makeEnv('render_sample', 5000, nextSeq(), run, {
          scene: 1, frames: 100, durationMs, gate: 'ready', maxFrameMs: 55, longFrames: 0, renderTier: 0
        }));
        if (end) lines.push(makeEnv('session_end', 6100, nextSeq(), run, {
          reason: 'shutdown', truncated: false, droppedAfterCap: 0,
          drops: { normalOverflow: 0, priorityOverflow: 0, closingDropped: 0, serializeFailed: 0 }
        }));
        await fs.writeFile(file, lines.join('\n'));
      }
      await write(a, 'a', 4000);
      for (const [durationMs, end, verdict, code] of [[4000, true, 'VALID', 0], [2000, true, 'WARN', 2], [4000, false, 'INVALID', 2]]) {
        await write(b, 'b', durationMs, end);
        const out = [];
        assert.equal(await runCli(['compare', a, b, '--json', '--strict'], {
          out: s => out.push(s), err: e => assert.fail(e)
        }), code);
        assert.equal(JSON.parse(out.join('')).verdict, verdict);
      }
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('rejects empty headerless arms (B02), case-variant self-compare & contradictory dev-settings (B03), and QPC mismatch (H02)', async () => {
    // B02 counterexample: two session_start-only files with null buildIdentity and zero ready samples MUST be INVALID!
    const emptyA = await buildArm({
      runId: '10101010101010101010101010101010',
      includeHeader: false, includeReadyRender: false, buildIdentity: null, attachProjector: false
    });
    const emptyB = await buildArm({
      runId: '20202020202020202020202020202020',
      includeHeader: false, includeReadyRender: false, buildIdentity: null, attachProjector: false
    });
    const emptyCmp = buildComparison(emptyA, emptyB);
    assert.equal(emptyCmp.verdict, 'INVALID');
    assert.equal(emptyCmp.valid, false);
    assert.ok(emptyCmp.issues.some(i => i.includes('missing session_header')));
    assert.ok(emptyCmp.issues.some(i => i.includes('zero gate=ready')));
    assert.ok(emptyCmp.issues.some(i => i.includes('missing required environment control buildIdentity')));

    // B03: uppercase vs lowercase identical runId must be caught as identical!
    const caseA = await buildArm({
      runId: 'AABBCCDDEEFF00112233445566778899',
      imageDecoding: 'load', imagesAtUse: false
    });
    const caseB = await buildArm({
      runId: 'aabbccddeeff00112233445566778899',
      imageDecoding: 'first-use', imagesAtUse: true
    });
    const caseCmp = buildComparison(caseA, caseB);
    assert.equal(caseCmp.valid, false);
    assert.ok(caseCmp.issues.some(i => i.includes('identical runId')));

    // B03: contradictory dev-settings receipts + unrecognized imageDecoding + mismatched dev-settings runId + H02 QPC conflict
    const badA = await buildArm({
      runId: '30303030303030303030303030303030',
      imageDecoding: 'bogus', imagesAtUse: false,
      devSettingsRunId: '40404040404040404040404040404040',
      extraDevSettings: [{ runId: '30303030303030303030303030303030', imageDecoding: 'load', imagesAtUse: false }],
      anchorQpcOrigin: QPC_ORIGIN + 12345
    });
    const goodB = await buildArm({
      runId: '50505050505050505050505050505050',
      imageDecoding: 'first-use', imagesAtUse: true
    });
    const badCmp = buildComparison(badA, goodB);
    assert.equal(badCmp.valid, false);
    assert.ok(badCmp.issues.some(i => i.includes('contradictory runIds')));
    assert.ok(badCmp.issues.some(i => i.includes('contradictory dev-settings')));
    assert.ok(badCmp.issues.some(i => i.includes('unrecognized dev-settings')));
  });
});

describe('freeze_probe & flight_recorder_dump strict decoding (M09)', () => {
  it('decodes freeze_probe fields and rejects malformed flight_recorder tuples while counting them', async () => {
    const runId = '77778888999900007777888899990000';
    const { lines, nextSeq } = makeBaseSessionLines(runId);

    lines.push(
      makeEnv('freeze_probe', 32500, nextSeq(), runId, {
        tier: 2, phase: 'queue_probe', ticketId: 101, uiTickAgeMs: 2400,
        probeRttMs: 2480.25, probePendingMs: null, queueStatusHiWord: 0x0038,
        dirtyGuardian: true, dirtyWorld: false, dirtyWebOverlay: true,
        foregroundPid: 4242, foregroundOwnedByCore: true, sessionForegroundOwnership: 'Core',
        rawAppActive: true, presentationActive: true, minimized: false,
        inDeactivateDebounce: false, sessionDrift: false, rawNotificationDrift: true,
        recoveryCover: false, recoveryWaiting: false, recoveryWaitReason: null,
        silentCounters: { delta: { webOverlayWmPaint: 3 }, total: { webOverlayWmPaint: 20 } }
      })
    );
    lines.push(
      makeEnv('flight_recorder_dump', 32510, nextSeq(), runId, {
        tier: 2, trigger: 'ui_stall', triggerValueMs: 2480.25, thresholdMs: 250.0,
        dumpSeq: 1, suppressedCount: 2, requestedWindowSec: 15.0, actualSpanSec: 12.4,
        overwrittenEntries: 18, entryCount: 4,
        entries: [
          [20110, 1, 5, 310.5, 0, 0, 1],
          [25000, 3, 5, 145.2, 220.4, 2.5, 7],
          [28000, 4, 5, 18.5, 165, 2, 1, 999], // invalid arity (8 != 7) -> rejected (M09)
          [30000, 6, 1, 'bad', 0, 0, 1]        // non-numeric -> rejected (M09)
        ]
      })
    );

    const summary = buildSummary(await parseSessionText(lines.join('\n')));
    assert.deepEqual(summary.stalls.freezeProbe.queueStatusObserved[0].flags, [
      'QS_POSTMESSAGE', 'QS_TIMER', 'QS_PAINT'
    ]);
    assert.equal(summary.stalls.flightRecorder.episodes[0].entryCount, 2);
    assert.equal(summary.stalls.flightRecorder.episodes[0].invalidEntries, 2);
    assert.equal(summary.stalls.flightRecorder.invalidEntriesTotal, 2);
  });
});

describe('ZIP-01 + H05 + H06 + H07 + H08 + M10 + M11: Hardened inspect-zip reader', () => {
  it('reads WebViewFailureReportCollector manifest.included + omittedOverflow, handles BOM, enforces explicit --session, and scrubs PII in zipSource', async () => {
    const runId = 'deadbeefcafebabe1234567890abcdef';
    const { lines, nextSeq } = makeBaseSessionLines(runId);
    lines.push(
      makeEnv('render_sample', 10000, nextSeq(), runId, {
        scene: 1, seq: 1, fps: 28.0, frames: 28, durationMs: 1000,
        longFrames: 0, maxFrameMs: 40, quality: 'HIGH', renderTier: 0,
        command: 1, admitted: true, gate: 'ready', recoveryMs: 0, as2Breakdown: null
      })
    );

    const zipBuf = buildTestZip([
      {
        name: 'meta.json',
        method: 0,
        // UTF-8 BOM prefix to verify M11 BOM stripping!
        data: '\uFEFF' + JSON.stringify({
          generatedAt: '2026-12-31T05:10:00Z',
          runId,
          slot: null,
          projectRoot: 'C:\\Users\\SecretPlayer\\Games\\CF7',
          machine: 'SECRET-PC-NAME',
          os: 'Microsoft Windows NT 10.0.22631.0',
          clr: '10.0.0',
          gitHead: '17fa3dfdc067'
        })
      },
      {
        name: `logs/perf-sessions/20261231T050000.0000000Z-4242-${runId}.jsonl`,
        method: 8,
        data: lines.join('\n') + '\n'
      },
      {
        name: 'logs/swf2es-dev/projector-9001.log',
        method: 8,
        data: makeProjectorLog({ runId, imageDecoding: 'first-use', imagesAtUse: true })
      },
      {
        name: 'webview-failures/manifest.json',
        method: 8,
        // Exact WebViewFailureReportCollector.cs:471-473 schema (ZIP-01)!
        data: '\uFEFF' + JSON.stringify({
          version: 2,
          included: [{ name: 'a.dmp' }, { name: 'b.dmp' }],
          omitted: [{ reason: 'size', candidate: 'c.dmp' }],
          omittedOverflow: 4
        })
      }
    ]);

    const rawUserPath = 'C:\\Users\\SecretPlayer\\Downloads\\diagnostic-test.zip';
    const report = await inspectDiagnosticZipBuffer(zipBuf, rawUserPath);

    // H07: PII scrubbed in zipSource, header.source, header.projectorSource!
    assert.doesNotMatch(report.zipSource, /SecretPlayer/);
    assert.match(report.zipSource, /<USERPROFILE>/);
    assert.doesNotMatch(report.summary.header.source, /SecretPlayer/);
    assert.doesNotMatch(report.summary.header.projectorSource, /SecretPlayer/);

    // ZIP-01: includedCount = 2, omittedCount = 1, omittedOverflow = 4, totalOmissions = 5
    assert.equal(report.inventory.crashpad.includedCount, 2);
    assert.equal(report.inventory.crashpad.omittedCount, 1);
    assert.equal(report.inventory.crashpad.omittedOverflow, 4);
    assert.equal(report.inventory.crashpad.totalOmissions, 5);

    // H08: Explicit --session that does not match OR is empty/whitespace MUST throw instead of falling back!
    await assert.rejects(
      () => inspectDiagnosticZipBuffer(zipBuf, rawUserPath, { sessionEntry: 'does-not-exist.jsonl' }),
      /not found in ZIP/
    );
    await assert.rejects(
      () => inspectDiagnosticZipBuffer(zipBuf, rawUserPath, { sessionEntry: '   ' }),
      /non-empty entry name/
    );
  });

  it('rejects CRC-32 corruption (H06), STORED size mismatch (H05), duplicate names (M10), and ignores symlinks', () => {
    // H06: Corrupt CRC-32 must throw
    const badCrcZip = buildTestZip([{ name: 'meta.json', method: 8, data: '{}', corruptCrc: true }]);
    const badEntries = readZipEntries(badCrcZip);
    assert.throws(() => extractZipEntryBuffer(badCrcZip, badEntries[0]), /CRC-32 mismatch/);

    // H05: STORED compressedSize !== uncompressedSize must throw
    const badStoredZip = buildTestZip([
      { name: 'meta.json', method: 0, data: 'hello', declaredUncompSize: 100 }
    ]);
    const storedEntries = readZipEntries(badStoredZip);
    assert.throws(() => extractZipEntryBuffer(badStoredZip, storedEntries[0]), /size mismatch/);

    // M10: Case-colliding duplicate entry names must throw
    const dupZip = buildTestZip([
      { name: 'logs/A.jsonl', method: 0, data: '{}' },
      { name: 'logs/a.jsonl', method: 0, data: '{}' }
    ]);
    assert.throws(() => readZipEntries(dupZip), /Duplicate or case-colliding/);

    // M10: Unix symlink entry is skipped safely
    const symlinkZip = buildTestZip([
      {
        name: 'logs/link.jsonl',
        method: 0,
        data: '/etc/passwd',
        versionMadeBy: (3 << 8) | 20,
        externalAttr: (0o120777 << 16) >>> 0
      },
      { name: 'meta.json', method: 0, data: '{}' }
    ]);
    const symEntries = readZipEntries(symlinkZip);
    assert.equal(symEntries.length, 1);
    assert.equal(symEntries[0].name, 'meta.json');
  });
});

describe('H07 + M07 + M12: Zero-PII CLI errors, null-tMs trajectories, and strict option validation', () => {
  it('preserves null timestamps in computeTrajectory without coercing to 0 (M07) and enforces per-command CLI flags (M12) + PII-free errors (H07)', async () => {
    const tr = computeTrajectory([
      { tMs: null, value: 10 },
      { tMs: null, value: 30 }
    ]);
    assert.equal(tr.samples, 2);
    assert.equal(tr.start, 10);
    assert.equal(tr.peak, 30);
    assert.equal(tr.slopePerMin, null);
    assert.equal(tr.durationSec, null);

    // M12: --json without command must write error to stderr and exit 1
    const errs1 = [];
    const code1 = await runCli(['--json'], { out: () => {}, err: s => errs1.push(s) });
    assert.equal(code1, 1);
    assert.ok(errs1.some(e => e.includes('missing subcommand')));

    // M12: value flag cannot consume another flag (--projector --json)
    const errs2 = [];
    const code2 = await runCli(['summarize', 'a.jsonl', '--projector', '--json'], {
      out: () => {},
      err: s => errs2.push(s)
    });
    assert.equal(code2, 1);
    assert.ok(errs2.some(e => e.includes('requires a value')));

    // M12: --search-dir is rejected on compare
    const errs3 = [];
    const code3 = await runCli(['compare', 'a.jsonl', 'b.jsonl', '--search-dir', '.'], {
      out: () => {},
      err: s => errs3.push(s)
    });
    assert.equal(code3, 1);
    assert.ok(errs3.some(e => e.includes('not valid for "compare"')));

    // H07: missing file under C:\Users\SecretName\... must be scrubbed in stderr!
    const errs4 = [];
    const code4 = await runCli(['summarize', 'C:\\Users\\SecretName\\missing-file.jsonl'], {
      out: () => {},
      err: s => errs4.push(s)
    });
    assert.equal(code4, 1);
    assert.doesNotMatch(errs4.join('\n'), /SecretName/);
    assert.match(errs4.join('\n'), /<USERPROFILE>/);

    // B02 + --strict CLI exit 2 on invalid empty arms
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cf7-prof-strict-'));
    try {
      const aPath = path.join(tmpDir, 'a.jsonl');
      const bPath = path.join(tmpDir, 'b.jsonl');
      await fs.writeFile(aPath, makeBaseSessionLines('1'.repeat(32), { includeHeader: false }).lines.join('\n') + '\n');
      await fs.writeFile(bPath, makeBaseSessionLines('2'.repeat(32), { includeHeader: false }).lines.join('\n') + '\n');
      const out = [];
      const strictCode = await runCli(['compare', aPath, bPath, '--strict', '--json'], {
        out: s => out.push(s),
        err: () => {}
      });
      assert.equal(strictCode, 2);
      assert.equal(JSON.parse(out.join('\n')).valid, false);
      const direct = await compareSessions(aPath, bPath);
      assert.equal(direct.valid, false);
      // Verify inspectDiagnosticZip file path works cleanly too
      const zPath = path.join(tmpDir, 'empty.zip');
      await fs.writeFile(zPath, buildTestZip([{ name: 'meta.json', method: 0, data: '{}' }]));
      const zRep = await inspectDiagnosticZip(zPath);
      assert.equal(zRep.entryCount, 1);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('handles malformed JSON lines, legacy v1 events, orphan webview_dispose begin, and scrubs user paths in span detail & presentationDiag allowlist', async () => {
    const raw = [
      '',
      'not valid json at all',
      '{"missingEventField": true}',
      JSON.stringify({ event: 'perf_sample', utc: UTC_ORIGIN, elapsedMs: 1000, sourceFps: 29.5 }),
      JSON.stringify({
        event: 'span',
        utc: isoAt(1200),
        elapsedMs: 1200,
        name: 'startup.load',
        durationMs: 55.2,
        detail: 'loaded from C:\\Users\\AliceSmith\\Documents\\test.dat'
      }),
      JSON.stringify({
        event: 'teardown_span',
        utc: isoAt(5000),
        elapsedMs: 5000,
        component: 'web_overlay',
        phase: 'begin',
        durationMs: null,
        clean: true,
        detail: 'webview_dispose'
      }),
      JSON.stringify({
        event: 'compositor_timing',
        utc: isoAt(4000),
        elapsedMs: 4000,
        ready: true,
        hudCostEffective: true,
        worldGapAvailable: false,
        presentationDiag: { enabled: true, completed: 5, leakedSecretPath: 'C:\\Users\\AliceSmith\\secret' }
      })
    ].join('\n');

    const summary = buildSummary(await parseSessionText(raw, 'C:\\Users\\AliceSmith\\logs\\s.jsonl'));
    assert.equal(summary.header.integrity.malformedLines, 2);
    assert.equal(summary.header.runId, null);
    assert.equal(summary.lifecycle.teardown.highlights.webViewDispose.orphanBegin, true);
    assert.equal('leakedSecretPath' in summary.pacing.compositor.lastPresentationDiag, false);
    assert.doesNotMatch(summary.header.source, /AliceSmith/);

    const text = formatSummaryText(summary);
    assert.doesNotMatch(text, /AliceSmith/);
    assert.match(text, /<USERPROFILE>/);
    assert.match(text, /BEGIN without completion/);
  });

  it('catches coreRunIdConflict without projector (B03), multi-anchor QPC conflict (H02), unknown subcommand PII (H07), and perf_sample Wave 2 frame attribution', async () => {
    const startRun = '11111111111111111111111111111111';
    const hdrRun = '22222222222222222222222222222222';
    const raw = [
      makeEnv('session_start', 0, 1, startRun, {
        schema: 'cf7.perf-profile.v2', utcOrigin: UTC_ORIGIN, qpcOrigin: QPC_ORIGIN, qpcFreq: QPC_FREQ,
        buildIdentity: 'a'.repeat(64)
      }),
      makeEnv('session_header', 50, 2, hdrRun, {
        runtimeMode: 'candidate', backendMode: 'fp20', compositorRoute: 'wgc',
        payloadClosureHash: 'b'.repeat(64), webViewVersion: '134.0', gpuPreferenceMode: 'auto',
        flashPlayerLeaf: 'Adobe Flash Player 20.exe', flashPlayerIs64Bit: false
      }),
      makeEnv('perf_sample', 1000, 3, startRun, {
        frameDomain: 'as2_server_current_frame', sourceFrameAvailable: true, as2SampleFrame: 1234,
        sourceFps: 29.8, acceptedFps: 29.8
      })
    ].join('\n');

    const conflictSum = buildSummary(await parseSessionText(raw));
    assert.equal(conflictSum.header.integrity.coreRunIdConflict, true);
    assert.equal(conflictSum.header.runId, null);
    assert.equal(conflictSum.pacing.perfSamples.sourceFrameAvailableSamples, 1);
    assert.equal(conflictSum.pacing.perfSamples.as2SampleFrame.max, 1234);

    const cmp = buildComparison(conflictSum, conflictSum);
    assert.equal(cmp.valid, false);
    assert.ok(cmp.issues.some(i => i.includes('Core runId conflict')));

    // H02: second profile-anchor disagreeing on qpcOrigin rejects QPC alignment
    const okRun = '33333333333333333333333333333333';
    const okSession = await parseSessionText(makeBaseSessionLines(okRun).lines.join('\n'));
    const twoAnchors =
      makeProjectorLog({ runId: okRun }) +
      `${isoAt(500)} ${JSON.stringify({
        type: 'profile-anchor', v: 2, runId: okRun, pid: 9001, parentPid: 4242, route: 'wgc',
        qpcOrigin: QPC_ORIGIN + 777, qpcFreq: QPC_FREQ, localQpcTicks: QPC_ORIGIN + 5000000, localQpcFreq: QPC_FREQ
      })}\n`;
    const multiAlign = alignProjectorTimeline(okSession, await parseProjectorText(twoAnchors));
    assert.equal(multiAlign.qpcAligned, false);
    assert.equal(multiAlign.status, 'rejected_qpc_mismatch');

    // H07: unknown subcommand carrying a Windows user path is redacted in stderr
    const errs = [];
    const code = await runCli(['C:\\Users\\SecretUser\\badcmd'], { out: () => {}, err: s => errs.push(s) });
    assert.equal(code, 1);
    assert.doesNotMatch(errs.join('\n'), /SecretUser/);
    assert.match(errs.join('\n'), /<USERPROFILE>/);
  });
});

describe('Wave 3 additive schema: W3-1 lineage, W3-2 passive freeze timers, W3-4 late-decode disambiguation', () => {
  it('validates W3-1 core/player/unknown WebView2 lineage, simultaneous-sum peaks (not sum-of-peaks), exact conservation & violation detection, and Wave 1/2 backward compat', async () => {
    const runId = 'a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0';
    const { lines, nextSeq } = makeBaseSessionLines(runId);

    // Tick 1 (t=0): core wv2 = 500 MiB, player wv2 = 100 MiB, unknown = 0 -> simultaneous = 600 MiB
    // Tick 2 (t=60s): core wv2 = 100 MiB, player wv2 = 500 MiB, unknown = 0 -> simultaneous = 600 MiB
    // Sum-of-peaks would be 1000 MiB, while true simultaneous peak is 600 MiB!
    const MiB = 1024 * 1024;
    const ticks = [
      { tMs: 0, coreMiB: 500, playerMiB: 100, unknownMiB: null, unknownCount: 1, unknownStatus: 'pid_reused', incPriv: 1 },
      { tMs: 60_000, coreMiB: 100, playerMiB: 500, unknownMiB: 0, unknownCount: 0, unknownStatus: null, incPriv: 0 }
    ];

    for (const tk of ticks) {
      const coreBytes = tk.coreMiB * MiB;
      const playerBytes = tk.playerMiB * MiB;
      const wv2Bytes = coreBytes + playerBytes;
      const procs = [
        { role: 'core', image: 'CRAZYFLASHER7MercenaryEmpire.Core.exe', pid: 4242, ppid: 1, is64Bit: true, wsBytes: 100 * MiB, privateBytes: 100 * MiB, handleCount: 400, gdiHandles: 30, userHandles: 20, pageFaultsTotal: 100, pageFaultsDelta: 5, cpuPct: 3 },
        { role: 'player', image: 'CF7.Swf2Es.Dev.exe', pid: 9001, ppid: 4242, is64Bit: true, wsBytes: 200 * MiB, privateBytes: 200 * MiB, handleCount: 300, gdiHandles: 15, userHandles: 10, pageFaultsTotal: 500, pageFaultsDelta: 20, cpuPct: 12 },
        { role: 'webview2', image: 'msedgewebview2.exe', pid: 9101, ppid: 4242, is64Bit: true, wsBytes: coreBytes, privateBytes: coreBytes, handleCount: 200, gdiHandles: 10, userHandles: 10, pageFaultsTotal: 300, pageFaultsDelta: 5, cpuPct: 4, webview2Owner: 'core', lineageStatus: 'resolved' },
        { role: 'webview2', image: 'msedgewebview2.exe', pid: 9201, ppid: 9001, is64Bit: true, wsBytes: playerBytes, privateBytes: playerBytes, handleCount: 250, gdiHandles: 10, userHandles: 10, pageFaultsTotal: 400, pageFaultsDelta: 10, cpuPct: 10, webview2Owner: 'player', lineageStatus: 'resolved' }
      ];
      if (tk.unknownCount > 0) {
        procs.push({
          role: 'webview2', image: 'msedgewebview2.exe', pid: 9301, ppid: 99999, is64Bit: true,
          wsBytes: null, privateBytes: null, handleCount: null, gdiHandles: null, userHandles: null,
          pageFaultsTotal: null, pageFaultsDelta: null, cpuPct: null,
          webview2Owner: 'unknown', lineageStatus: tk.unknownStatus
        });
      }
      const totalBytes = 300 * MiB + wv2Bytes;
      lines.push(
        makeEnv('process_resources', tk.tMs, nextSeq(), runId, {
          system: { availPhysBytes: 2000 * MiB, totalPhysBytes: 8192 * MiB, commitTotalBytes: 10000 * MiB, commitLimitBytes: 15500 * MiB },
          clr: { gcGen0: 5, gcGen1: 1, gcGen2: 0, gcHeapBytes: 32 * MiB, gcPauseMs: 2.0, threadPoolThreads: 6, threadPoolPending: 0 },
          processes: procs,
          totals: {
            count: procs.length,
            wsBytes: totalBytes,
            privateBytes: totalBytes,
            totalPrivMiB: totalBytes / MiB,
            totalWsMiB: totalBytes / MiB,
            handleCount: 1150, gdiHandles: 65, userHandles: 50, pageFaultsDelta: 40, cpuPct: 29,
            webview2Count: 2 + tk.unknownCount,
            webview2CoreCount: 1,
            webview2PlayerCount: 1,
            webview2UnknownCount: tk.unknownCount,
            webview2PrivateBytes: wv2Bytes,
            webview2CorePrivateBytes: coreBytes,
            webview2PlayerPrivateBytes: playerBytes,
            webview2UnknownPrivateBytes: tk.unknownCount > 0 ? null : 0,
            webview2WsBytes: wv2Bytes,
            webview2CoreWsBytes: coreBytes,
            webview2PlayerWsBytes: playerBytes,
            webview2UnknownWsBytes: tk.unknownCount > 0 ? null : 0,
            webview2PrivMiB: wv2Bytes / MiB,
            webview2CorePrivMiB: tk.coreMiB,
            webview2PlayerPrivMiB: tk.playerMiB,
            webview2UnknownPrivMiB: tk.unknownCount > 0 ? null : 0,
            webview2WsMiB: wv2Bytes / MiB,
            webview2CoreWsMiB: tk.coreMiB,
            webview2PlayerWsMiB: tk.playerMiB,
            webview2UnknownWsMiB: tk.unknownCount > 0 ? null : 0,
            webview2IncompletePrivateCount: tk.incPriv,
            webview2IncompleteWsCount: tk.incPriv
          }
        })
      );
    }

    const summary = buildSummary(await parseSessionText(lines.join('\n')));
    const wl = summary.resources.processTree.webview2Lineage;
    assert.equal(wl.available, true);
    assert.equal(wl.core.privateMiB.peak, 500);
    assert.equal(wl.player.privateMiB.peak, 500);
    // Critical: simultaneous WebView2 peak MUST be 600 MiB (NOT sum-of-peaks 1000 MiB!)
    assert.equal(wl.simultaneousWebView2PrivateMiB.peak, 600);
    assert.equal(wl.conservation.exact, true);
    assert.equal(wl.conservation.countViolations, 0);
    assert.equal(wl.conservation.privateByteViolations, 0);
    assert.equal(wl.conservation.wsByteViolations, 0);
    assert.equal(wl.incompletePrivateSamples, 1);
    assert.equal(wl.lineageStatusCounts.resolved, 4);
    assert.equal(wl.lineageStatusCounts.pid_reused, 1);
    // Legacy role: "webview2" preserved intact
    assert.equal(summary.resources.processTree.byRole.webview2.privateMiB.peak, 600);

    const text = formatSummaryText(summary);
    assert.match(text, /webview2 lineage \(simultaneous Priv peak=600\.0 MiB, conservation=EXACT\)/);
    assert.match(text, /wv2_core/);
    assert.match(text, /wv2_player/);

    // G3-08: compare text renders WebView2 Simultaneous Peak + Core/Player/Unknown rows
    const wv2CmpText = formatComparisonText(buildComparison(summary, summary));
    assert.match(wv2CmpText, /WebView2 Simultaneous Peak/);
    assert.match(wv2CmpText, /WebView2 Unknown Priv Peak/);

    // Intentional conservation violation MUST be caught!
    const badRunId = 'b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0';
    const { lines: badLines, nextSeq: badSeq } = makeBaseSessionLines(badRunId);
    badLines.push(
      makeEnv('process_resources', 0, badSeq(), badRunId, {
        system: {}, clr: {},
        processes: [
          { role: 'webview2', image: 'msedgewebview2.exe', pid: 9101, ppid: 4242, privateBytes: 400 * MiB, wsBytes: 400 * MiB, webview2Owner: 'core', lineageStatus: 'resolved' }
        ],
        totals: {
          count: 1, privateBytes: 400 * MiB, wsBytes: 400 * MiB,
          webview2Count: 1, webview2CoreCount: 1, webview2PlayerCount: 0, webview2UnknownCount: 0,
          webview2PrivateBytes: 999 * MiB, // violates conservation (400 !== 999)!
          webview2CorePrivateBytes: 400 * MiB, webview2PlayerPrivateBytes: 0, webview2UnknownPrivateBytes: 0,
          webview2WsBytes: 400 * MiB, webview2CoreWsBytes: 400 * MiB, webview2PlayerWsBytes: 0, webview2UnknownWsBytes: 0
        }
      })
    );
    const badSum = buildSummary(await parseSessionText(badLines.join('\n')));
    assert.equal(badSum.resources.processTree.webview2Lineage.conservation.exact, false);
    assert.equal(badSum.resources.processTree.webview2Lineage.conservation.privateByteViolations, 1);

    // Wave 1/2 backward compatibility: no lineage fields -> available=false, exact=null
    const oldRunId = 'c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0';
    const { lines: oldLines, nextSeq: oldSeq } = makeBaseSessionLines(oldRunId);
    oldLines.push(
      makeEnv('process_resources', 0, oldSeq(), oldRunId, {
        system: {}, clr: {},
        processes: [{ role: 'webview2', image: 'msedgewebview2.exe', pid: 9101, ppid: 4242, privateBytes: 200 * MiB, wsBytes: 200 * MiB }],
        totals: { count: 1, privateBytes: 200 * MiB, wsBytes: 200 * MiB }
      })
    );
    const oldSum = buildSummary(await parseSessionText(oldLines.join('\n')));
    assert.equal(oldSum.resources.processTree.webview2Lineage.available, false);
    assert.equal(oldSum.resources.processTree.webview2Lineage.conservation.exact, null);
  });

  it('parses W3-2 freeze_probe passive cover/timer/transition fields and W3-4 late-decode disambiguation counters', async () => {
    const runId = 'd0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0';
    const { lines, nextSeq } = makeBaseSessionLines(runId);

    // Event 1: legitimate panel-takeover cover (recoveryCover=true, recoveryDemand=false)
    lines.push(
      makeEnv('freeze_probe', 10000, nextSeq(), runId, {
        tier: 2, phase: 'queue_probe', ticketId: 1, uiTickAgeMs: 2100, probeRttMs: 120.5,
        queueStatusHiWord: 0x0010, recoveryCover: true, recoveryWaiting: false, recoveryWaitReason: null,
        recoveryCoverAgeMs: 420.5, lastCompositorTickAgeMs: 15.2, recoveryDemand: false,
        transitionActive: false, transitionPhase: null, lastTransitionTimerTickAgeMs: null,
        silentCounters: { delta: {}, total: {} }
      })
    );
    // Event 2: active recovery wait during scene transition (recoveryCover=true, recoveryDemand=true)
    lines.push(
      makeEnv('freeze_probe', 12000, nextSeq(), runId, {
        tier: 2, phase: 'stale_enter', ticketId: null, uiTickAgeMs: 2600, probeRttMs: null,
        queueStatusHiWord: null, recoveryCover: true, recoveryWaiting: true, recoveryWaitReason: 'geometry_pending',
        recoveryCoverAgeMs: 1850.0, lastCompositorTickAgeMs: 920.0, recoveryDemand: true,
        transitionActive: true, transitionPhase: 'loading', lastTransitionTimerTickAgeMs: 26.5,
        silentCounters: { delta: {}, total: {} }
      })
    );

    const session = await parseSessionText(lines.join('\n'));
    const projLines = [
      `${isoAt(100)} swf2es-0.1.75 Git host route=wgc`,
      `${isoAt(120)} ${JSON.stringify({
        type: 'profile-anchor', v: 2, runId, pid: 9001, parentPid: 4242, route: 'wgc',
        qpcOrigin: QPC_ORIGIN, qpcFreq: QPC_FREQ, localQpcTicks: QPC_ORIGIN + 120 * 10_000,
        localQpcFreq: QPC_FREQ, utcOrigin: UTC_ORIGIN
      })}`,
      `${isoAt(150)} WebView2 134.0.3124.93`,
      `${isoAt(200)} ${JSON.stringify({
        type: 'dev-settings', runId, parentPid: 4242, phaseProfile: false, visual: false,
        imageDecoding: 'first-use', drawer: 'auto', deProfile: false, skipUnchanged: false,
        imagesAtUse: true, autoDrawerReady: true
      })}`,
      `${isoAt(5000)} ${JSON.stringify({
        type: 'probe', loaded: true, visible: true, frame: 50, steps: 50, draws: 50,
        bufferWidth: 1600, bufferHeight: 900, quality: 'MEDIUM', requestedSamples: 2,
        displayBitmapCount: 0, displayBitmapBytes: 0, interpolationEnabled: false, errors: 0, storageErrors: 0,
        bitmaps: {
          decodedImageScope: 'observable_buffers_excluding_lazy_lossless',
          startupDecodedUncovered: true,
          libraries: 143, decodedBitmapCount: 12, decodedBitmapBytes: 5 * 1024 * 1024,
          pendingLateCount: 478, lateDecodedCount: 12,
          lateDecodedObserved: 12,
          lateDecodeHookedCalls: 2,
          lateDecodedBeforeHook: 9,
          lateDecodedUnwrappedDelta: 1,
          window: { decodes: 2, totalMs: 58.2, maxMs: 55.2, over33: 1, over100: 0, errors: 0 },
          total: { decodes: 2, totalMs: 58.2, maxMs: 55.2, over33: 1, over100: 0, errors: 0 }
        }
      })}`
    ].join('\n');

    const summary = buildSummary(session, await parseProjectorText(projLines));

    // W3-2 assertions (G3-06 factual coverWithDemandEvents / coverWithoutDemandEvents / coverWithDemandWaitingEvents)
    const ptDiag = summary.stalls.freezeProbe.passiveTimerDiagnostics;
    assert.equal(ptDiag.available, true);
    assert.equal(ptDiag.recoveryCoverAgeMs.max, 1850);
    assert.equal(ptDiag.lastCompositorTickAgeMs.max, 920);
    assert.equal(ptDiag.recoveryDemandCounts.coverWithoutDemandEvents, 1);
    assert.equal(ptDiag.recoveryDemandCounts.coverWithDemandEvents, 1);
    assert.equal(ptDiag.recoveryDemandCounts.coverWithDemandWaitingEvents, 1);
    assert.equal(ptDiag.transitionActiveEvents, 1);
    assert.equal(ptDiag.transitionPhaseCounts.loading, 1);
    assert.equal(ptDiag.lastTransitionTimerTickAgeMs.max, 26.5);

    // W3-4 assertions
    const ld = summary.resources.projectorBitmaps.lateDecodeDisambiguation;
    assert.equal(ld.available, true);
    assert.equal(ld.lateDecodedObserved, 12);
    assert.equal(ld.lateDecodeHookedCalls, 2);
    assert.equal(ld.lateDecodedBeforeHook, 9);
    assert.equal(ld.lateDecodedUnwrappedDelta, 1);
    assert.equal(ld.hookMatchesFirstUseCount, true);

    const text = formatSummaryText(summary);
    assert.match(text, /late-decode disambiguation: observed=12\s+hookedCalls=2\s+beforeHook=9\s+unwrappedDelta=1/);
    assert.match(text, /passive timers: coverAgeMax=1850\.0ms/);
    assert.match(text, /cover\(demand=1, waiting=1, noDemand=1\)/);

    // G3-07: Empty {} decode buckets must NOT fabricate 0 firstUseDecode; terminal W3-4 counters follow latest snapshot
    const emptyBucketProj = [
      `${isoAt(100)} swf2es-0.1.75 Git host route=wgc`,
      `${isoAt(5000)} ${JSON.stringify({
        type: 'probe', loaded: true, visible: true, frame: 10, steps: 10, draws: 10,
        bufferWidth: 1600, bufferHeight: 900, quality: 'MEDIUM', requestedSamples: 2,
        displayBitmapCount: 1, displayBitmapBytes: 4096, interpolationEnabled: false, errors: 0, storageErrors: 0,
        bitmaps: { decodedBitmapCount: 1, decodedBitmapBytes: 4096, window: {}, total: {} }
      })}`
    ].join('\n');
    const emptyBucketSum = buildSummary(session, await parseProjectorText(emptyBucketProj));
    assert.equal(emptyBucketSum.resources.projectorBitmaps.decodeTelemetryAvailable, false);
    assert.equal(emptyBucketSum.resources.projectorBitmaps.firstUseDecode, null);

    // G3-08: compare text output renders WebView2 Simultaneous Peak + Unknown + 4 Late Decoded* rows
    const cmpText = formatComparisonText(buildComparison(summary, summary));
    assert.match(cmpText, /Late Decoded Observed/);
    assert.match(cmpText, /Late Decode Hooked Calls/);
    assert.match(cmpText, /Late Decoded Before Hook/);
    assert.match(cmpText, /Late Decoded Unwrapped/);
  });
});
