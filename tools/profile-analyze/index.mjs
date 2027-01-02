#!/usr/bin/env node
// CF7 Profile Log v2 & swf2es Projector CLI Analyzer.
// Zero external dependencies; compatible with Node.js v20.12+ and Node.js 24.x.

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSessionFile } from './lib/parse-session.mjs';
import {
  discoverMatchingProjectorLog,
  parseProjectorFile
} from './lib/parse-projector.mjs';
import { buildSummary, formatSummaryText } from './lib/summarize.mjs';
import { buildComparison, formatComparisonText } from './lib/compare.mjs';
import {
  formatZipInspectionText,
  inspectDiagnosticZipFile
} from './lib/zip-reader.mjs';
import { redactUserPaths } from './lib/stats.mjs';

async function resolveSessionInput(inputPath) {
  const resolved = path.resolve(inputPath);
  const stat = await fs.stat(resolved);
  if (stat.isFile()) {
    return { sessionPath: resolved, extraSearchDirs: [] };
  }
  if (!stat.isDirectory()) {
    throw new Error(`Input is neither a file nor a directory: ${redactUserPaths(inputPath)}`);
  }

  const candidateSessionDirs = [
    path.join(resolved, 'logs', 'perf-sessions'),
    path.join(resolved, 'perf-sessions'),
    resolved
  ];
  const extraSearchDirs = [
    resolved,
    path.join(resolved, 'logs', 'swf2es-dev'),
    path.join(resolved, 'swf2es-dev'),
    path.join(resolved, 'tmp', 'swf2es-dev', 'profile')
  ];

  for (const dir of candidateSessionDirs) {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    const jsonls = [];
    for (const ent of entries) {
      if (!ent.isFile() || !ent.name.toLowerCase().endsWith('.jsonl')) continue;
      if (ent.name.toLowerCase() === 'perf-latest.jsonl') continue;
      const full = path.join(dir, ent.name);
      const st = await fs.stat(full);
      jsonls.push({ full, mtimeMs: st.mtimeMs });
    }
    if (jsonls.length > 0) {
      jsonls.sort((a, b) => b.mtimeMs - a.mtimeMs || b.full.localeCompare(a.full));
      return { sessionPath: jsonls[0].full, extraSearchDirs };
    }
  }

  throw new Error(`No perf-session .jsonl file found under directory: ${redactUserPaths(inputPath)}`);
}

export async function summarizeSession(inputPath, options = {}) {
  const { sessionPath, extraSearchDirs } = await resolveSessionInput(inputPath);
  const session = await parseSessionFile(sessionPath);

  let projector = null;
  let discovery = null;
  if (options.projectorPath) {
    projector = await parseProjectorFile(path.resolve(options.projectorPath));
  } else {
    const runId = session.sessionStart?.runId ?? session.sessionHeader?.runId ?? null;
    const searchDirs = [...extraSearchDirs];
    if (options.searchDir) searchDirs.unshift(options.searchDir);
    discovery = await discoverMatchingProjectorLog(sessionPath, runId, searchDirs);
    if (discovery.path) {
      projector = await parseProjectorFile(discovery.path);
    }
  }

  const summary = buildSummary(session, projector);
  if (discovery) {
    summary.header.timeline.alignment.autoDiscovered = Boolean(discovery.path);
    summary.header.timeline.alignment.candidatesScanned = discovery.candidatesScanned;
    if (discovery.matchedPaths.length > 1) {
      summary.header.timeline.alignment.warnings.push(
        `multiple projector logs matched runId (${discovery.matchedPaths.length}); selected newest`
      );
    }
  }
  return summary;
}

export async function compareSessions(armAPath, armBPath, options = {}) {
  const [armA, armB] = await Promise.all([
    summarizeSession(armAPath, {
      projectorPath: options.projectorA,
      searchDir: options.searchDirA
    }),
    summarizeSession(armBPath, {
      projectorPath: options.projectorB,
      searchDir: options.searchDirB
    })
  ]);
  return buildComparison(armA, armB, { frameSource: options.frameSource === true });
}

export async function inspectDiagnosticZip(zipPath, options = {}) {
  return inspectDiagnosticZipFile(path.resolve(zipPath), {
    sessionEntry: options.sessionEntry
  });
}

function usageText() {
  return [
    'CF7 Profile Log v2 Analyzer (zero-dependency Node.js CLI)',
    '',
    'Usage:',
    '  node tools/profile-analyze/index.mjs summarize <perf-session.jsonl|dir> [--projector <projector.log>] [--search-dir <dir>] [--json]',
    '  node tools/profile-analyze/index.mjs compare <armA.jsonl> <armB.jsonl> [--projectorA <a.log>] [--projectorB <b.log>] [--frame-source] [--strict] [--json]',
    '  node tools/profile-analyze/index.mjs inspect-zip <diagnostic.zip> [--session <entryName>] [--json]',
    '',
    'Options:',
    '  --projector <file>    Explicit projector-*.log path (auto-discovered by runId when omitted)',
    '  --search-dir <dir>    Additional directory to search when auto-discovering projector-*.log',
    '  --projectorA <file>   Explicit projector-*.log for Arm A in compare mode',
    '  --projectorB <file>   Explicit projector-*.log for Arm B in compare mode',
    '  --session <name>      Select a specific perf-session entry inside diagnostic zip',
    '  --strict              Exit with code 2 when compare verdict is WARN or INVALID',
    '  --frame-source        Compare WGC and GPU delivery on one swf2es build, with native source receipts',
    '  --json                Output machine-readable JSON instead of text report',
    '  -h, --help            Show this help message'
  ].join('\n');
}

const ALLOWED_FLAGS_BY_COMMAND = {
  summarize: new Set(['projector', 'search-dir', 'json', 'help']),
  compare: new Set(['projectorA', 'projectorB', 'frame-source', 'strict', 'json', 'help']),
  'inspect-zip': new Set(['session', 'json', 'help'])
};

function parseCliArgs(argv) {
  const positionals = [];
  const flags = Object.create(null);
  const valueFlags = new Set([
    '--projector',
    '--search-dir',
    '--projectorA',
    '--projectorB',
    '--session'
  ]);

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      flags.help = true;
    } else if (arg === '--json') {
      flags.json = true;
    } else if (arg === '--strict') {
      flags.strict = true;
    } else if (arg === '--frame-source') {
      flags['frame-source'] = true;
    } else if (valueFlags.has(arg)) {
      // M12: Do not silently consume another flag token as the value of a value option.
      if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) {
        throw new Error(`Option ${arg} requires a value`);
      }
      flags[arg.slice(2)] = argv[++i];
    } else if (arg.startsWith('--')) {
      throw new Error(`Unknown option: ${arg}`);
    } else {
      positionals.push(arg);
    }
  }

  return { command: positionals[0] ?? null, args: positionals.slice(1), flags };
}

export async function runCli(
  argv,
  io = {
    out: s => process.stdout.write(s + '\n'),
    err: s => process.stderr.write(s + '\n')
  }
) {
  let parsed;
  try {
    parsed = parseCliArgs(argv);
  } catch (err) {
    io.err(`Error: ${redactUserPaths(err.message)}\n\n${usageText()}`);
    return 1;
  }

  if (parsed.flags.help) {
    io.out(usageText());
    return 0;
  }
  if (!parsed.command) {
    io.err(`Error: missing subcommand\n\n${usageText()}`);
    return 1;
  }

  const allowed = ALLOWED_FLAGS_BY_COMMAND[parsed.command];
  if (!allowed) {
    io.err(`Error: unknown subcommand "${redactUserPaths(parsed.command)}"\n\n${usageText()}`);
    return 1;
  }

  // M12: Reject options that do not belong to this subcommand.
  for (const key of Object.keys(parsed.flags)) {
    if (!allowed.has(key)) {
      io.err(`Error: option --${key} is not valid for "${parsed.command}"\n\n${usageText()}`);
      return 1;
    }
  }

  try {
    if (parsed.command === 'summarize') {
      if (parsed.args.length !== 1) {
        io.err('Error: summarize requires exactly 1 positional argument: <perf-session.jsonl|dir>');
        return 1;
      }
      const summary = await summarizeSession(parsed.args[0], {
        projectorPath: parsed.flags.projector,
        searchDir: parsed.flags['search-dir']
      });
      io.out(parsed.flags.json ? JSON.stringify(summary, null, 2) : formatSummaryText(summary));
      return 0;
    }

    if (parsed.command === 'compare') {
      if (parsed.args.length !== 2) {
        io.err('Error: compare requires exactly 2 positional arguments: <armA.jsonl> <armB.jsonl>');
        return 1;
      }
      const cmp = await compareSessions(parsed.args[0], parsed.args[1], {
        projectorA: parsed.flags.projectorA,
        projectorB: parsed.flags.projectorB,
        frameSource: parsed.flags['frame-source'] === true
      });
      io.out(parsed.flags.json ? JSON.stringify(cmp, null, 2) : formatComparisonText(cmp));
      if (parsed.flags.strict && !cmp.strictValid) return 2;
      return 0;
    }

    if (parsed.command === 'inspect-zip') {
      if (parsed.args.length !== 1) {
        io.err('Error: inspect-zip requires exactly 1 positional argument: <diagnostic.zip>');
        return 1;
      }
      const report = await inspectDiagnosticZip(parsed.args[0], {
        sessionEntry: parsed.flags.session
      });
      io.out(parsed.flags.json ? JSON.stringify(report, null, 2) : formatZipInspectionText(report));
      return 0;
    }

    return 1;
  } catch (err) {
    // H07: Always scrub raw user profile paths from CLI error output.
    io.err(`Error: ${redactUserPaths(err?.message ?? String(err))}`);
    return 1;
  }
}

const isMain =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();

if (isMain) {
  const code = await runCli(process.argv.slice(2));
  process.exitCode = code;
}
