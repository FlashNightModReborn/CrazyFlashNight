#!/usr/bin/env node
/**
 * Measure the current selector's JSON/XML bytes with the real minifier and
 * per-entry DEFLATE (ZIP's compression method). No source or payload is written.
 * --minify-config can preserve an old minify policy while using today's selector.
 * --config can be a frozen config; --repo resolves its original repoRoot.
 * This is compression evidence, not a Windows ZIP or player-runtime verdict.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";
import { deflateRawSync } from "node:zlib";
import { loadConfig, collect, filterFiles, createMinifyPathMatcher, minifyByExtension } from "../packages/core/dist/index.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const options = {};
for (let i = 2; i < process.argv.length; i += 2) {
    const key = process.argv[i];
    if (!["--config", "--repo", "--minify-config"].includes(key) || !process.argv[i + 1]) {
        throw new Error("用法: node scripts/compare-minify.mjs [--config <yaml>] [--repo <root>] [--minify-config <old-yaml>]");
    }
    options[key] = process.argv[i + 1];
}
const config = loadConfig(options["--config"] || path.join(here, "../pack.config.yaml"));
if (options["--repo"]) config.source.repoRoot = path.resolve(options["--repo"]);
if (config.source.mode !== "worktree") throw new Error("测量需要真实 worktree 字节；请使用冻结检出");
const selected = filterFiles((await collect(config)).files, config).included;
const minifyPolicy = options["--minify-config"] ? loadConfig(options["--minify-config"]).output.minify : config.output.minify;
const minify = createMinifyPathMatcher({ ...minifyPolicy, enabled: true,
    extensions: minifyPolicy?.extensions || [".json", ".xml"] });
const results = { schema: "cf7-minify-comparison.v1", method: "per-entry DEFLATE level=6; no ZIP container; no derived regeneration",
    selectedFiles: selected.length, selectedBytes: 0, textFiles: 0, eligibleFiles: 0, changedFiles: 0, fallbackFiles: 0,
    rawBytes: 0, minifiedBytes: 0, rawDeflateBytes: 0, minifiedDeflateBytes: 0,
    minifyMs: 0, rawDeflateMs: 0, minifiedDeflateMs: 0, byExtension: {} };
for (const entry of selected) {
    const file = path.join(config.source.repoRoot, entry.path);
    results.selectedBytes += fs.statSync(file).size;
    const ext = path.extname(entry.path).toLowerCase();
    if (ext !== ".json" && ext !== ".xml") continue;
    const raw = fs.readFileSync(file);
    let candidate = raw;
    results.textFiles++;
    if (minify(entry.path)) {
        results.eligibleFiles++;
        const start = performance.now();
        const value = minifyByExtension(raw.toString("utf8"), ext);
        if (value === null) results.fallbackFiles++;
        else candidate = Buffer.from(value, "utf8");
        results.minifyMs += performance.now() - start;
    }
    if (!raw.equals(candidate)) results.changedFiles++;
    let start = performance.now();
    const rawCompressed = deflateRawSync(raw, { level: 6 }).length;
    results.rawDeflateMs += performance.now() - start;
    start = performance.now();
    const minifiedCompressed = deflateRawSync(candidate, { level: 6 }).length;
    results.minifiedDeflateMs += performance.now() - start;
    const row = results.byExtension[ext] ??= { files: 0, rawBytes: 0, minifiedBytes: 0, rawDeflateBytes: 0, minifiedDeflateBytes: 0 };
    row.files++;
    for (const [field, value] of Object.entries({ rawBytes: raw.length, minifiedBytes: candidate.length,
        rawDeflateBytes: rawCompressed, minifiedDeflateBytes: minifiedCompressed })) {
        row[field] += value;
        results[field] += value;
    }
}
results.savedDeflateBytes = results.rawDeflateBytes - results.minifiedDeflateBytes;
results.savedPercentOfCompressedText = 100 * results.savedDeflateBytes / results.rawDeflateBytes;
for (const key of ["minifyMs", "rawDeflateMs", "minifiedDeflateMs"]) results[key] = Math.round(results[key]);
console.log(JSON.stringify(results, null, 2));
