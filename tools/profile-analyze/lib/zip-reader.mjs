// Hardened pure Node.js zero-dependency ZIP Central Directory reader (STORED + DEFLATE via node:zlib)
// and DiagnosticPackager zip inspector.
// Closes ZIP-01, H05, H06, H07, H08, B03, M10, M11 without any external shells or temp files.

import { promises as fs } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { parseSessionText, probeSessionTextHeader } from './parse-session.mjs';
import { parseProjectorText, probeProjectorTextHeader } from './parse-projector.mjs';
import { buildSummary, formatSummaryText } from './summarize.mjs';
import { normalizeRunId, redactUserPaths, sanitizeSourceLabel } from './stats.mjs';

const SIG_EOCD = 0x06054b50;
const SIG_CEN = 0x02014b50;
const SIG_LOC = 0x04034b50;

export const MAX_ZIP_FILE_BYTES = 128 * 1024 * 1024; // 128 MiB archive input ceiling
export const MAX_ENTRY_UNCOMPRESSED_BYTES = 64 * 1024 * 1024; // 64 MiB per-entry ceiling
export const MAX_TOTAL_EXTRACTED_BYTES = 128 * 1024 * 1024; // 128 MiB aggregate extraction ceiling
export const MAX_ZIP_ENTRIES = 4096;

// IEEE 802.3 CRC-32 lookup table for full ZIP integrity verification (H06).
const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC32_TABLE[i] = c >>> 0;
}

export function computeCrc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function isSafeZipEntryName(name) {
  if (!name || name.includes('\0')) return false;
  if (name.startsWith('/') || name.startsWith('\\') || /^[A-Za-z]:/.test(name)) {
    return false;
  }
  const segments = name.split(/[\\/]+/);
  return !segments.includes('..');
}

function isUnixSymlink(versionMadeBy, externalAttr) {
  const hostOs = (versionMadeBy >>> 8) & 0xff;
  if (hostOs !== 3) return false; // 3 = UNIX
  const mode = (externalAttr >>> 16) & 0o170000;
  return mode === 0o120000;
}

/**
 * Scan backward for a structurally valid, single-disk, non-ZIP64 EOCD record (H06).
 */
function findValidEocd(buf) {
  const minOffset = Math.max(0, buf.length - 22 - 65535);
  let sawEocdCandidate = false;
  let lastStructuralError = null;

  for (let pos = buf.length - 22; pos >= minOffset; pos--) {
    if (buf.readUInt32LE(pos) !== SIG_EOCD) continue;
    const commentLen = buf.readUInt16LE(pos + 20);
    if (pos + 22 + commentLen !== buf.length) continue;

    sawEocdCandidate = true;
    const diskNum = buf.readUInt16LE(pos + 4);
    const cdStartDisk = buf.readUInt16LE(pos + 6);
    const diskEntries = buf.readUInt16LE(pos + 8);
    const totalEntries = buf.readUInt16LE(pos + 10);
    const cdSize = buf.readUInt32LE(pos + 12);
    const cdOffset = buf.readUInt32LE(pos + 16);

    if (
      diskNum === 0xffff ||
      cdStartDisk === 0xffff ||
      diskEntries === 0xffff ||
      totalEntries === 0xffff ||
      cdSize === 0xffffffff ||
      cdOffset === 0xffffffff
    ) {
      lastStructuralError = 'ZIP64 archives are not supported by the lightweight inspector';
      continue;
    }
    if (diskNum !== 0 || cdStartDisk !== 0 || diskEntries !== totalEntries) {
      lastStructuralError = 'Multi-disk ZIP archives are not supported';
      continue;
    }
    if (totalEntries > MAX_ZIP_ENTRIES) {
      lastStructuralError = `ZIP entry count exceeds safety ceiling (${totalEntries} > ${MAX_ZIP_ENTRIES})`;
      continue;
    }
    if (cdOffset + cdSize > pos) {
      lastStructuralError = 'ZIP Central Directory overlaps EOCD or exceeds file bounds';
      continue;
    }
    if (totalEntries > 0 && (cdSize < 46 || buf.readUInt32LE(cdOffset) !== SIG_CEN)) {
      lastStructuralError = 'ZIP Central Directory signature missing at declared offset';
      continue;
    }
    return { eocdOffset: pos, totalEntries, cdSize, cdOffset };
  }

  if (sawEocdCandidate && lastStructuralError) {
    throw new Error(lastStructuralError);
  }
  throw new Error('ZIP End-of-Central-Directory record not found');
}

/**
 * Parse a ZIP buffer's Central Directory with strict structural, ZIP64, symlink,
 * NUL-byte, duplicate-name, and exact directory-length checks (H05 + H06 + M10).
 */
export function readZipEntries(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) {
    throw new Error('Invalid ZIP buffer (too small)');
  }
  if (buf.length > MAX_ZIP_FILE_BYTES) {
    throw new Error(`ZIP archive exceeds safety ceiling (${buf.length} B > ${MAX_ZIP_FILE_BYTES} B)`);
  }

  const { totalEntries, cdSize, cdOffset } = findValidEocd(buf);
  const cdEnd = cdOffset + cdSize;
  const entries = [];
  const seenNames = new Set();
  let cursor = cdOffset;

  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > cdEnd || buf.readUInt32LE(cursor) !== SIG_CEN) {
      throw new Error(`Corrupt ZIP Central Directory header at offset ${cursor}`);
    }
    const versionMadeBy = buf.readUInt16LE(cursor + 4);
    const flags = buf.readUInt16LE(cursor + 8);
    const method = buf.readUInt16LE(cursor + 10);
    const crc32 = buf.readUInt32LE(cursor + 16);
    const compressedSize = buf.readUInt32LE(cursor + 20);
    const uncompressedSize = buf.readUInt32LE(cursor + 24);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const diskStart = buf.readUInt16LE(cursor + 34);
    const externalAttr = buf.readUInt32LE(cursor + 38);
    const localHeaderOffset = buf.readUInt32LE(cursor + 42);

    // H06: Reject per-entry ZIP64 / multi-disk sentinels.
    if (
      compressedSize === 0xffffffff ||
      uncompressedSize === 0xffffffff ||
      localHeaderOffset === 0xffffffff ||
      diskStart === 0xffff ||
      diskStart !== 0
    ) {
      throw new Error('ZIP64 or multi-disk entry is not supported');
    }

    const nameStart = cursor + 46;
    const nameEnd = nameStart + nameLen;
    const recordEnd = nameEnd + extraLen + commentLen;
    if (recordEnd > cdEnd) {
      throw new Error('ZIP Central Directory entry extends beyond declared directory size');
    }

    const rawName = buf.subarray(nameStart, nameEnd).toString('utf8');
    const name = rawName.replace(/\\/g, '/');

    if (isSafeZipEntryName(name) && !name.endsWith('/') && !isUnixSymlink(versionMadeBy, externalAttr)) {
      const lower = name.toLowerCase();
      // M10: Reject duplicate or case-colliding normalized entry names.
      if (seenNames.has(lower)) {
        throw new Error(`Duplicate or case-colliding ZIP entry name: "${redactUserPaths(name)}"`);
      }
      seenNames.add(lower);

      entries.push({
        name,
        flags,
        method,
        crc32,
        compressedSize,
        uncompressedSize,
        localHeaderOffset,
        cdOffset
      });
    }

    cursor = recordEnd;
  }

  // H06: Require exact Central Directory consumption.
  if (cursor !== cdEnd) {
    throw new Error(`ZIP Central Directory trailing bytes mismatch (cursor=${cursor}, expected=${cdEnd})`);
  }

  return entries;
}

/**
 * Extract and verify one entry from a ZIP buffer (STORED=0 or DEFLATE=8) (H05 + H06).
 * Validates local header consistency, exact output length, per-entry & aggregate caps, and CRC-32.
 */
export function extractZipEntryBuffer(buf, entry, budget = null) {
  if (entry.uncompressedSize > MAX_ENTRY_UNCOMPRESSED_BYTES) {
    throw new Error(
      `ZIP entry "${redactUserPaths(entry.name)}" exceeds per-entry safety ceiling (${entry.uncompressedSize} B > ${MAX_ENTRY_UNCOMPRESSED_BYTES} B)`
    );
  }
  if (budget) {
    if (budget.extractedBytes + entry.uncompressedSize > budget.maxTotalBytes) {
      throw new Error(
        `ZIP aggregate extracted bytes exceed safety ceiling (${budget.maxTotalBytes} B)`
      );
    }
    // H05: Charge declared uncompressed size against aggregate budget BEFORE inflating,
    // so failed optional metadata inflations cannot repeatedly burn budget.
    budget.extractedBytes += entry.uncompressedSize;
  }

  const off = entry.localHeaderOffset;
  const maxLocalBound = entry.cdOffset ?? buf.length;
  if (off + 30 > maxLocalBound || buf.readUInt32LE(off) !== SIG_LOC) {
    throw new Error(`Corrupt local file header for "${redactUserPaths(entry.name)}"`);
  }

  const localFlags = buf.readUInt16LE(off + 6);
  const localMethod = buf.readUInt16LE(off + 8);
  const localCrc = buf.readUInt32LE(off + 14);
  const localCompSize = buf.readUInt32LE(off + 18);
  const localUncompSize = buf.readUInt32LE(off + 22);
  const localNameLen = buf.readUInt16LE(off + 26);
  const localExtraLen = buf.readUInt16LE(off + 28);

  const localNameStart = off + 30;
  const localNameEnd = localNameStart + localNameLen;
  const dataStart = localNameEnd + localExtraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > maxLocalBound) {
    throw new Error(`Compressed data exceeds local region for "${redactUserPaths(entry.name)}"`);
  }

  const localName = buf.subarray(localNameStart, localNameEnd).toString('utf8').replace(/\\/g, '/');
  if (localName !== entry.name) {
    throw new Error(`Local header filename disagrees with Central Directory for "${redactUserPaths(entry.name)}"`);
  }
  if (localMethod !== entry.method) {
    throw new Error(`Local header compression method disagrees with Central Directory for "${redactUserPaths(entry.name)}"`);
  }

  // Respect legitimate bit-3 data descriptor semantics: only compare local sizes/CRC when bit 3 is clear.
  const hasDataDescriptor = (localFlags & 0x0008) !== 0 || (entry.flags & 0x0008) !== 0;
  if (!hasDataDescriptor) {
    if (
      localCrc !== entry.crc32 ||
      localCompSize !== entry.compressedSize ||
      localUncompSize !== entry.uncompressedSize
    ) {
      throw new Error(`Local header metadata disagrees with Central Directory for "${redactUserPaths(entry.name)}"`);
    }
  }

  const compressed = buf.subarray(dataStart, dataEnd);
  let output;
  if (entry.method === 0) {
    // H05: STORED entry MUST have compressedSize === uncompressedSize.
    if (entry.compressedSize !== entry.uncompressedSize) {
      throw new Error(
        `STORED ZIP entry "${redactUserPaths(entry.name)}" size mismatch (compressed=${entry.compressedSize}, uncompressed=${entry.uncompressedSize})`
      );
    }
    output = Buffer.from(compressed);
  } else if (entry.method === 8) {
    const bound = Math.min(entry.uncompressedSize, MAX_ENTRY_UNCOMPRESSED_BYTES);
    output =
      bound === 0
        ? inflateRawSync(compressed, { maxOutputLength: 1 })
        : inflateRawSync(compressed, { maxOutputLength: bound });
  } else {
    throw new Error(`Unsupported ZIP compression method ${entry.method} for "${redactUserPaths(entry.name)}"`);
  }

  // H06: Verify exact decoded byte length and IEEE 802.3 CRC-32.
  if (output.length !== entry.uncompressedSize) {
    throw new Error(
      `Decoded size mismatch for "${redactUserPaths(entry.name)}" (got=${output.length}, declared=${entry.uncompressedSize})`
    );
  }
  const actualCrc = computeCrc32(output);
  if (actualCrc !== entry.crc32) {
    throw new Error(
      `CRC-32 mismatch for "${redactUserPaths(entry.name)}" (got=0x${actualCrc.toString(16)}, expected=0x${entry.crc32.toString(16)})`
    );
  }

  return output;
}

function sanitizeMetaJson(raw) {
  if (!raw || typeof raw !== 'object') return null;
  // H07: Omit machine name & local projectRoot path to preserve zero-PII output.
  return {
    generatedAt: typeof raw.generatedAt === 'string' ? raw.generatedAt : null,
    runId: normalizeRunId(raw.runId),
    slot: typeof raw.slot === 'string' ? raw.slot : null,
    os: typeof raw.os === 'string' ? raw.os : null,
    clr: typeof raw.clr === 'string' ? raw.clr : null,
    is64BitProcess: typeof raw.is64BitProcess === 'boolean' ? raw.is64BitProcess : null,
    is64BitOS: typeof raw.is64BitOS === 'boolean' ? raw.is64BitOS : null,
    processorCount: typeof raw.processorCount === 'number' ? raw.processorCount : null,
    workingSetMB: typeof raw.workingSetMB === 'number' ? raw.workingSetMB : null,
    gitHead: typeof raw.gitHead === 'string' ? raw.gitHead : null
  };
}

function parseJsonUtf8StripBom(buf) {
  const text = buf.toString('utf8').replace(/^\uFEFF/, '');
  return JSON.parse(text);
}

/**
 * Inspect a DiagnosticPackager zip buffer directly, auto-correlating perf-sessions/*.jsonl
 * with logs/swf2es-dev/projector-*.log by normalized 32-hex runId.
 */
export async function inspectDiagnosticZipBuffer(buf, sourceLabel = '<zip>', options = {}) {
  const safeZipSource = sanitizeSourceLabel(sourceLabel);
  const entries = readZipEntries(buf);
  const byName = new Map(entries.map(e => [e.name.toLowerCase(), e]));
  const budget = { extractedBytes: 0, maxTotalBytes: MAX_TOTAL_EXTRACTED_BYTES };
  const warnings = [];

  // M11: Strip UTF-8 BOM and record explicit warning if meta.json fails to parse.
  let meta = null;
  const metaEntry = byName.get('meta.json');
  if (metaEntry) {
    try {
      meta = sanitizeMetaJson(parseJsonUtf8StripBom(extractZipEntryBuffer(buf, metaEntry, budget)));
    } catch (err) {
      warnings.push(`meta.json parse failed: ${redactUserPaths(err?.message ?? String(err))}`);
    }
  }

  // ZIP-01: Read WebViewFailureReportCollector.cs:471-473 exact keys (included, omitted, omittedOverflow).
  let crashpadSummary = null;
  const manifestEntry = byName.get('webview-failures/manifest.json');
  if (manifestEntry) {
    try {
      const m = parseJsonUtf8StripBom(extractZipEntryBuffer(buf, manifestEntry, budget));
      const includedCount = Array.isArray(m.included)
        ? m.included.length
        : Array.isArray(m.collected)
          ? m.collected.length
          : 0;
      const omittedCount = Array.isArray(m.omitted) ? m.omitted.length : 0;
      const omittedOverflow =
        typeof m.omittedOverflow === 'number' && Number.isFinite(m.omittedOverflow)
          ? m.omittedOverflow
          : 0;
      crashpadSummary = {
        version: typeof m.version === 'number' ? m.version : null,
        includedCount,
        collectedCount: includedCount, // legacy alias kept in sync with includedCount
        omittedCount,
        omittedOverflow,
        totalOmissions: omittedCount + omittedOverflow
      };
    } catch (err) {
      warnings.push(
        `webview-failures/manifest.json parse failed: ${redactUserPaths(err?.message ?? String(err))}`
      );
    }
  }

  const sessionEntries = entries
    .filter(e => /^logs\/perf-sessions\/[^/]+\.jsonl$/i.test(e.name))
    .sort((a, b) => b.name.localeCompare(a.name));

  const projectorEntries = entries
    .filter(e => /^logs\/swf2es-dev\/projector-[^/]+\.log$/i.test(e.name))
    .sort((a, b) => b.name.localeCompare(a.name));

  const failureEntries = entries
    .filter(e => /^logs\/swf2es-dev\/failure-[^/]+\.log$/i.test(e.name))
    .sort((a, b) => b.name.localeCompare(a.name));

  // H05: Lightweight header scan for inventory; only fully parse selected session + matched projector!
  const sessionInventory = [];
  const sessionTexts = new Map();
  for (const se of sessionEntries) {
    const text = extractZipEntryBuffer(buf, se, budget).toString('utf8');
    const hdr = probeSessionTextHeader(text);
    sessionInventory.push({
      entry: redactUserPaths(se.name),
      rawEntry: se.name,
      runId: hdr.runId,
      parsedEvents: hdr.parsedEvents,
      packagerTailGaps: hdr.packagerTailGaps
    });
    sessionTexts.set(se.name, text);
  }

  const projectorInventory = [];
  const projectorTexts = new Map();
  for (const pe of projectorEntries) {
    const text = extractZipEntryBuffer(buf, pe, budget).toString('utf8');
    const hdr = probeProjectorTextHeader(text);
    projectorInventory.push({
      entry: redactUserPaths(pe.name),
      rawEntry: pe.name,
      runId: hdr.runId,
      hasRunIdConflict: hdr.hasRunIdConflict,
      route: hdr.route,
      packagerTailGaps: hdr.packagerTailGapCount,
      packagerTailGapBytes: hdr.packagerTailGapBytes,
      lines: hdr.lines
    });
    projectorTexts.set(pe.name, text);
  }

  const failures = failureEntries.map(fe => {
    const text = redactUserPaths(extractZipEntryBuffer(buf, fe, budget).toString('utf8'));
    const firstLine =
      text
        .split(/\r?\n/)
        .map(l => l.trim())
        .find(Boolean) ?? '';
    return {
      entry: redactUserPaths(fe.name),
      bytes: fe.uncompressedSize,
      firstLine: firstLine.slice(0, 200)
    };
  });

  // H08: Explicit --session MUST be non-empty and match exactly one entry; NEVER silently fall back!
  let selectedInv = null;
  if (options.sessionEntry !== undefined) {
    if (typeof options.sessionEntry !== 'string' || !options.sessionEntry.trim()) {
      throw new Error('Requested --session value must be a non-empty entry name');
    }
    const needle = options.sessionEntry.trim().replace(/\\/g, '/').toLowerCase();
    const matches = sessionInventory.filter(
      s => s.rawEntry.toLowerCase() === needle || s.rawEntry.toLowerCase().endsWith('/' + needle)
    );
    if (matches.length === 0) {
      throw new Error(`Requested --session entry not found in ZIP: ${redactUserPaths(options.sessionEntry)}`);
    }
    if (matches.length > 1) {
      throw new Error(
        `Requested --session "${redactUserPaths(options.sessionEntry)}" is ambiguous (${matches.length} matches)`
      );
    }
    selectedInv = matches[0];
  } else {
    if (meta?.runId) {
      selectedInv = sessionInventory.find(s => s.runId === meta.runId) ?? null;
    }
    if (!selectedInv && sessionInventory.length > 0) {
      selectedInv = sessionInventory[0];
    }
  }

  let summary = null;
  if (selectedInv) {
    const parsedSession = await parseSessionText(
      sessionTexts.get(selectedInv.rawEntry),
      `${safeZipSource}!${selectedInv.entry}`
    );
    // B03: Require unambiguous, conflict-free 32-hex runId match before attaching a ZIP projector log.
    const coreRunId = parsedSession.sessionStart?.runId ?? parsedSession.sessionHeader?.runId ?? null;
    let matchedProjector = null;
    if (coreRunId) {
      const projMatches = projectorInventory.filter(
        p => !p.hasRunIdConflict && p.runId === coreRunId
      );
      if (projMatches.length > 0) {
        const chosenProj = projMatches[0];
        matchedProjector = await parseProjectorText(
          projectorTexts.get(chosenProj.rawEntry),
          `${safeZipSource}!${chosenProj.entry}`
        );
      }
    }
    summary = buildSummary(parsedSession, matchedProjector);
  }

  return {
    zipSource: safeZipSource,
    entryCount: entries.length,
    warnings,
    meta,
    inventory: {
      perfSessions: sessionInventory.map(({ rawEntry, ...pub }) => pub),
      projectorLogs: projectorInventory.map(({ rawEntry, ...pub }) => pub),
      failureLogs: failures,
      crashpad: crashpadSummary
    },
    selectedSessionEntry: selectedInv?.entry ?? null,
    summary
  };
}

export async function inspectDiagnosticZipFile(zipPath, options = {}) {
  const st = await fs.stat(zipPath);
  if (st.size > MAX_ZIP_FILE_BYTES) {
    throw new Error(
      `ZIP file exceeds safety ceiling (${st.size} B > ${MAX_ZIP_FILE_BYTES} B): ${sanitizeSourceLabel(zipPath)}`
    );
  }
  const buf = await fs.readFile(zipPath);
  return inspectDiagnosticZipBuffer(buf, zipPath, options);
}

export function formatZipInspectionText(report) {
  const lines = [];
  lines.push('========================================================================');
  lines.push(`DIAGNOSTIC ZIP INSPECTION: ${report.zipSource} (${report.entryCount} entries)`);
  lines.push('========================================================================');
  if (report.warnings?.length > 0) {
    for (const w of report.warnings) lines.push(`  [ZIP WARN] ${w}`);
  }
  if (report.meta) {
    const m = report.meta;
    lines.push(
      `  meta.json: generatedAt=${m.generatedAt ?? 'n/a'}  runId=${m.runId ?? 'n/a'}  os=${m.os ?? 'n/a'}  clr=${m.clr ?? 'n/a'}  gitHead=${m.gitHead ?? 'n/a'}`
    );
  }
  lines.push(
    `  inventory: perfSessions=${report.inventory.perfSessions.length}  projectorLogs=${report.inventory.projectorLogs.length}  failureLogs=${report.inventory.failureLogs.length}`
  );
  for (const s of report.inventory.perfSessions) {
    const mark = s.entry === report.selectedSessionEntry ? '*' : ' ';
    lines.push(
      `   ${mark} ${s.entry}  runId=${s.runId ?? 'n/a'}  events=${s.parsedEvents}  tailGaps=${s.packagerTailGaps}`
    );
  }
  for (const p of report.inventory.projectorLogs) {
    lines.push(
      `     ${p.entry}  runId=${p.runId ?? 'n/a'}${p.hasRunIdConflict ? ' (CONFLICT!)' : ''}  route=${p.route ?? 'n/a'}  lines=${p.lines}  tailGaps=${p.packagerTailGaps}  omittedBytes=${p.packagerTailGapBytes ?? 'unknown'}`
    );
  }
  if (report.inventory.failureLogs.length > 0) {
    lines.push('  [FAILURE LOGS PRESENT]');
    for (const f of report.inventory.failureLogs) {
      lines.push(`    ! ${f.entry} (${f.bytes} B): ${f.firstLine}`);
    }
  }
  if (report.inventory.crashpad) {
    const cp = report.inventory.crashpad;
    lines.push(
      `  webview crashpad: included=${cp.includedCount}  omitted=${cp.omittedCount}  omittedOverflow=${cp.omittedOverflow}`
    );
  }

  if (report.summary) {
    lines.push('');
    lines.push(formatSummaryText(report.summary));
  } else {
    lines.push('');
    lines.push('  (No logs/perf-sessions/*.jsonl found inside this diagnostic zip.)');
  }

  return lines.join('\n');
}
