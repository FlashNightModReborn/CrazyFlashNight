import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import type { FilterResult, PackerOptions, PackResult, LayerSummary, PackConfig } from "./types.js";
import { OutputDirNotOwnedError } from "./types.js";
import { isPathInsideRoot } from "./path-utils.js";
import { getTagBlobInfo } from "./content-hash.js";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { validateGitRef, validateGitPath } from "./git-utils.js";
import { createMinifyPathMatcher, minifyByExtension } from "./minify.js";
import { applyEstimatedSizes } from "./summary.js";
import { estimateEtaMs } from "./format.js";
import { freezeGitSource, snapshotCleanInputs, verifyCleanInputs, validateReleasePaths, rawHash, rawFileHash } from "./release-inputs.js";
import type { CleanInputSnapshot } from "./release-inputs.js";

const OUTPUT_DIR_MARKER = ".cf7-packer-output";
const tooltipCompiler = "launcher/scripts/dist/tooltip-catalog-compiler.js";
const tooltipReceipt = "data/tooltip/tooltip-catalog.manifest.json";
const preparedTooltips = new Set(["data/tooltip/tooltip-catalog.json", tooltipReceipt, "launcher/web/generated/archive-equipment.json"]);
const loaderModules = new Map([
  ["scripts/asLoader.swf", "resident"], ["scripts/asLoaderShared.swf", "shared"], ["scripts/asLoaderLogic.swf", "boot"]
]);

/**
 * 校验输出目录安全性。此校验无论 forceClean 如何，一律执行，不可跳过。
 */
export function validateOutputDir(outputDir: string, repoRoot: string): void {
  const resolved = path.resolve(outputDir);
  const resolvedRepo = path.resolve(repoRoot);

  // 拒绝: 系统根目录
  const root = path.parse(resolved).root;
  if (resolved === root) {
    throw new Error(`输出目录不能是系统根目录: ${resolved}`);
  }

  // 拒绝: 用户主目录
  const home = path.resolve(os.homedir());
  if (resolved === home) {
    throw new Error(`输出目录不能是用户主目录: ${resolved}`);
  }

  // 拒绝: outputDir 等于 repoRoot
  if (resolved === resolvedRepo) {
    throw new Error(`输出目录不能等于仓库根目录: ${resolved}`);
  }

  // 拒绝: outputDir 是 repoRoot 的祖先（即 repoRoot 在 outputDir 内部）
  if (isPathInsideRoot(resolved, resolvedRepo)) {
    throw new Error(`输出目录不能包含仓库根目录: ${resolved}`);
  }
}

/**
 * 处理 clean 逻辑: 标记文件检查 + 清理 + 创建。
 * 仅在 !dryRun 时调用。
 */
function prepareOutputDir(resolvedOutputDir: string, clean: boolean, forceClean: boolean): void {
  const dirExisted = fs.existsSync(resolvedOutputDir);

  if (clean && dirExisted) {
    const markerPath = path.join(resolvedOutputDir, OUTPUT_DIR_MARKER);
    if (!fs.existsSync(markerPath) && !forceClean) {
      throw new OutputDirNotOwnedError(resolvedOutputDir);
    }
    fs.rmSync(resolvedOutputDir, { recursive: true, force: true });
  }

  fs.mkdirSync(resolvedOutputDir, { recursive: true });

  // 仅在目录是本次新建或经过 clean 后才写标记。
  // 不对已存在的非 clean 目录写标记，防止静默领养。
  if (!dirExisted || clean) {
    fs.writeFileSync(
      path.join(resolvedOutputDir, OUTPUT_DIR_MARKER),
      `created=${new Date().toISOString()}\n`,
      "utf8"
    );
  }
}

/**
 * 执行打包：将 filter 结果中的 included 文件复制到输出目录。
 *
 * - dry-run 模式：只统计，不复制
 * - execute 模式：实际复制，每个文件前检查 signal.aborted
 */
export async function pack(
  filterResult: FilterResult,
  config: PackConfig,
  options: PackerOptions
): Promise<PackResult> {
  validateOutputDir(options.outputDir, config.source.repoRoot);
  validateReleasePaths(filterResult.included.map(entry => entry.path), options.outputDir);
  config = freezeGitSource(config);
  const regenerated = filterResult.included.some(entry => entry.path === tooltipCompiler) ? preparedTooltips : new Set<string>();
  const cleanInputs = await snapshotCleanInputs(filterResult, config, regenerated, options.signal);
  const selected = filterResult.included.map(entry => loaderModules.get(entry.path)).filter((name): name is string => Boolean(name));
  if (options.dryRun || config.source.mode === "git-tag" || selected.length === 0) {
    return packFiles(filterResult, config, options, undefined, cleanInputs);
  }
  validateOutputDir(options.outputDir, config.source.repoRoot);
  const started = Date.now();
  // Snapshot only the selected loaders under one short resource lock. All
  // later work, including unrelated file copies, reads those immutable bytes.
  const snapshot = fs.mkdtempSync(path.join(os.tmpdir(), "cf7-asloader-pack-"));
  try {
    const windows = process.platform === "win32";
    // The Electron build bundles this module into web/dist/electron/main.cjs;
    // CLI, source and bundle all sit under the same pack.config.yaml.
    let packerRoot = path.dirname(fileURLToPath(import.meta.url));
    while (!fs.existsSync(path.join(packerRoot, "pack.config.yaml"))) {
      const parent = path.dirname(packerRoot);
      if (parent === packerRoot) throw new Error("Cannot locate the cf7-packer workspace");
      packerRoot = parent;
    }
    const helper = windows ? path.join(packerRoot, "scripts/snapshot-asloader.ps1")
      : path.resolve(packerRoot, "../asloader_artifact_set.py");
    const args = windows
      ? ["-NoProfile", "-NonInteractive", "-InputFormat", "None", "-ExecutionPolicy", "Bypass", "-File", helper,
         "-ProjectRoot", config.source.repoRoot, "-Destination", snapshot, "-Modules", selected.join(",")]
      : [helper, "copy", "--root", config.source.repoRoot, "--destination", snapshot, "--modules", ...selected];
    const result = spawnSync(windows ? "powershell.exe" : "python3", args, { encoding: "utf8", windowsHide: true, timeout: 180_000 });
    if (result.error || result.status !== 0) {
      return {mode: "execute", cancelled: false, totalFiles: filterResult.included.length, copiedFiles: 0,
        totalSize: 0, layers: filterResult.layers, outputDir: path.resolve(options.outputDir), duration: Date.now() - started,
        errors: [{ path: config.source.repoRoot, error: "Cannot read the asLoader set: " + (result.error?.message || result.stderr) }]};
    }
    const packed = await packFiles(filterResult, config, options, snapshot, cleanInputs);
    packed.duration = Date.now() - started;
    return packed;
  } finally {
    fs.rmSync(snapshot, { recursive: true, force: true });
  }
}

async function packFiles(filterResult: FilterResult, config: PackConfig, options: PackerOptions,
  loaderSnapshot?: string, cleanInputs?: CleanInputSnapshot): Promise<PackResult> {
  const startTime = Date.now();
  const { dryRun, outputDir, clean, forceClean, signal, onProgress } = options;
  const repoRoot = config.source.repoRoot;
  const isGitTag = config.source.mode === "git-tag";
  const tag = config.source.tag;

  const resolvedOutputDir = path.resolve(outputDir);
  const shouldMinifyPath = createMinifyPathMatcher(config.output.minify);
  const generatesTooltips = filterResult.included.some(entry => entry.path === tooltipCompiler);

  // 安全校验（无论 dryRun/forceClean 均执行）
  validateOutputDir(resolvedOutputDir, repoRoot);

  if (!dryRun) {
    prepareOutputDir(resolvedOutputDir, clean, forceClean ?? false);
    // An interrupted incremental pack cannot advertise an older snapshot as ready.
    if (generatesTooltips) fs.rmSync(path.join(resolvedOutputDir, tooltipReceipt), {force:true});
  }

  // git-tag 模式下预取文件大小（单次 git ls-tree -rl）
  let gitBlobSizes: Map<string, number> | undefined;
  if (isGitTag && tag) {
    try {
      const blobInfo = await getTagBlobInfo(repoRoot, tag, signal);
      gitBlobSizes = new Map<string, number>();
      for (const [p, info] of blobInfo) {
        gitBlobSizes.set(p, info.size);
      }
    } catch {
      // 获取失败不阻塞打包
    }
  }

  const errors: Array<{ path: string; error: string }> = [];
  let copiedFiles = 0;
  let totalSize = 0;
  let cancelled = false;
  const packedEntries = new Map<string, number>();
  const progressLabel = dryRun ? "预览打包内容" : "复制打包文件";
  let lastProgressEmitAt = 0;

  onProgress?.({
    phase: "pack",
    current: 0,
    total: filterResult.included.length,
    label: progressLabel,
    detail: `共 ${filterResult.included.length} 个文件`
  });

  for (const entry of filterResult.included) {
    if (signal?.aborted) {
      cancelled = true;
      break;
    }

    if (dryRun) {
      // dry-run: 统计文件大小
      if (isGitTag && gitBlobSizes) {
        const size = gitBlobSizes.get(entry.path);
        if (size !== undefined) {
          totalSize += size;
          packedEntries.set(entry.path, size);
        }
      } else if (!isGitTag) {
        try {
          const stat = fs.statSync(path.join(repoRoot, entry.path));
          totalSize += stat.size;
          packedEntries.set(entry.path, stat.size);
        } catch {
          // 文件不可读，跳过大小统计
        }
      }
      copiedFiles++;
      emitPackProgress(onProgress, progressLabel, startTime, copiedFiles, filterResult.included.length, entry.path, () => lastProgressEmitAt, (value) => {
        lastProgressEmitAt = value;
      });
      continue;
    }

    // Prepared after all selected source files have been copied, including tag packs.
    if (generatesTooltips && preparedTooltips.has(entry.path)) continue;
    // 实际复制
    const destPath = path.join(resolvedOutputDir, entry.path);
    const destDir = path.dirname(destPath);

    try {
      fs.mkdirSync(destDir, { recursive: true });

      if (isGitTag && tag) {
        // 从 git tag 提取文件内容
        let content = await gitShowFile(repoRoot, tag, entry.path, signal);
        if (signal?.aborted) {
          cancelled = true;
          break;
        }
        const ext = path.extname(entry.path).toLowerCase();
        if (shouldMinifyPath(entry.path)) {
          const minified = minifyByExtension(content.toString("utf8"), ext);
          if (minified !== null) content = Buffer.from(minified, "utf8");
        }
        fs.writeFileSync(destPath, content);
        totalSize += content.length;
        packedEntries.set(entry.path, content.length);
      } else {
        const srcPath = loaderSnapshot && loaderModules.has(entry.path)
          ? path.join(loaderSnapshot, path.basename(entry.path))
          : path.join(repoRoot, entry.path);
        const ext = path.extname(entry.path).toLowerCase();
        const srcStat = fs.statSync(srcPath);
        if (cleanInputs) {
          // Copy the same bytes that were approved, including the locked loader
          // snapshot. A concurrent edit cannot be silently added to the package.
          let size = srcStat.size;
          if (shouldMinifyPath(entry.path)) {
            let bytes = fs.readFileSync(srcPath);
            if (rawHash(bytes) !== cleanInputs.rawHashes.get(entry.path)) throw new Error("发行输入在预检后发生变化");
            const minified = minifyByExtension(bytes.toString("utf8"), ext);
            if (minified !== null) bytes = Buffer.from(minified, "utf8");
            fs.writeFileSync(destPath, bytes);
            size = bytes.length;
          } else {
            fs.copyFileSync(srcPath, destPath);
            if (rawFileHash(destPath) !== cleanInputs.rawHashes.get(entry.path)) throw new Error("发行输入或复制字节在预检后发生变化");
          }
          fs.chmodSync(destPath, srcStat.mode);
          totalSize += size;
          packedEntries.set(entry.path, size);
        } else if (shouldMinifyPath(entry.path)) {
          const raw = fs.readFileSync(srcPath, "utf8");
          const minified = minifyByExtension(raw, ext);
          if (minified !== null) {
            fs.writeFileSync(destPath, minified, "utf8");
            fs.chmodSync(destPath, srcStat.mode);
            totalSize += Buffer.byteLength(minified, "utf8");
            packedEntries.set(entry.path, Buffer.byteLength(minified, "utf8"));
          } else {
            fs.copyFileSync(srcPath, destPath);
            fs.chmodSync(destPath, srcStat.mode);
            totalSize += srcStat.size;
            packedEntries.set(entry.path, srcStat.size);
          }
        } else {
          fs.copyFileSync(srcPath, destPath);
          fs.chmodSync(destPath, srcStat.mode);
          totalSize += srcStat.size;
          packedEntries.set(entry.path, srcStat.size);
        }
      }
      copiedFiles++;
      emitPackProgress(onProgress, progressLabel, startTime, copiedFiles, filterResult.included.length, entry.path, () => lastProgressEmitAt, (value) => {
        lastProgressEmitAt = value;
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      errors.push({ path: entry.path, error: message });
    }
  }

  // Worktree and tag packs both derive from the files actually selected and copied.
  // Old tags without the shared compiler keep their original launcher's assets.
  if (!dryRun && !cancelled && !errors.length && generatesTooltips) {
    try {
      const producer = createRequire(import.meta.url)("../../../../tooltip-catalog.cjs");
      const result = producer.preparePackage(resolvedOutputDir, packedEntries);
      for (const file of Object.keys(producer.assets(result))) {
        const size = fs.statSync(path.join(resolvedOutputDir, file)).size;
        if (!packedEntries.has(file)) copiedFiles++;
        totalSize += size - (packedEntries.get(file) ?? 0);
        packedEntries.set(file, size);
      }
    } catch (err) {
      errors.push({ path: "data/tooltip/tooltip-catalog.json", error: err instanceof Error ? err.message : String(err) });
    }
  }

  const layers: LayerSummary[] = applyEstimatedSizes(
    filterResult.layers.map((l) => ({ ...l })),
    filterResult.included.map((entry) => ({
      ...entry,
      size: packedEntries.get(entry.path)
    }))
  );

  // Validate actual copied bytes once, sharing content metadata with local compile checks.
  const coreSwfPaths = new Set([
    "scripts/asLoader.swf",
    "scripts/asLoaderShared.swf",
    "scripts/asLoaderLogic.swf",
    "CRAZYFLASHER7MercenaryEmpire.swf"
  ]);
  if (!dryRun && !cancelled && errors.length === 0 &&
      filterResult.included.some(entry => coreSwfPaths.has(entry.path))) {
    let tempCatalogDir: string | null = null;
    try {
      const catalogArgs: string[] = [];
      if (isGitTag && tag) {
        validateGitRef(tag);
        const probe = spawnSync("git", ["cat-file", "-t", `${tag}:tools/asloader-modules.json`], {
          cwd: repoRoot,
          encoding: "utf8",
          timeout: 15_000
        });
        if (probe.status === 0 && probe.stdout.trim() === "blob") {
          const catalogBytes = await gitShowFile(repoRoot, tag, "tools/asloader-modules.json", signal);
          tempCatalogDir = fs.mkdtempSync(path.join(os.tmpdir(), "cf7-packer-catalog-"));
          const tempCatalogPath = path.join(tempCatalogDir, "asloader-modules.json");
          fs.writeFileSync(tempCatalogPath, catalogBytes);
          catalogArgs.push("--catalog", tempCatalogPath);
        } else {
          catalogArgs.push("--no-catalog");
        }
      } else {
        const worktreeCatalog = path.join(repoRoot, "tools/asloader-modules.json");
        if (fs.existsSync(worktreeCatalog)) {
          catalogArgs.push("--catalog", worktreeCatalog);
        } else {
          catalogArgs.push("--no-catalog");
        }
      }

      const audit = spawnSync(process.execPath, [
        path.join(repoRoot, "tools/audit-as2-class-embedding.js"), "--root", resolvedOutputDir,
        "--files-json", "-", "--cache-dir", path.join(repoRoot, "tmp/swf-metadata-cache"), "--json",
        ...catalogArgs
      ], { input: JSON.stringify(filterResult.included.map(entry => entry.path)), encoding: "utf8", maxBuffer: 2 * 1024 * 1024, timeout: 300_000 });
      if (audit.error || audit.status !== 0) {
        errors.push({ path: resolvedOutputDir, error: "AS2 production class ownership: " + (audit.error?.message || audit.stdout || audit.stderr) });
      }
    } finally {
      if (tempCatalogDir) {
        fs.rmSync(tempCatalogDir, { recursive: true, force: true });
      }
    }
  }

  // The package must prove the actually copied Core/SWF/Web combination. This
  // does not run for previews or data-only custom packs, and never promotes runtime.
  // Historical archive reproduction of pre-#499 tags requires an explicit caller opt-in;
  // a missing proof file alone never relaxes formal or workspace packing.
  const skipLegacyTagArchive = isGitTag && Boolean(tag) && options.allowLegacyUnverifiedTagArchive === true;
  if (!dryRun && !cancelled && errors.length === 0 && !skipLegacyTagArchive &&
      filterResult.included.some(entry => entry.path === "runtime/CRAZYFLASHER7MercenaryEmpire.Core.dll")) {
    let schemaProjection: string | undefined;
    try {
      if (isGitTag && tag) {
        // The existing source freezer already resolved the tag to one commit.
        // Check that commit's generated contract; never borrow the current index.
        schemaProjection = fs.mkdtempSync(path.join(os.tmpdir(), "cf7-settings-schema-"));
        for (const relative of ["tools/generate-settings-authority-schema.js", "launcher/contracts/settings-authority.v2.json",
          "launcher/src/Save/SettingsCanonical.Schema.cs", "scripts/类定义/org/flashNight/neur/Server/SettingsCanonicalSchema.as"]) {
          const file = path.join(schemaProjection, relative);
          fs.mkdirSync(path.dirname(file), {recursive: true});
          fs.writeFileSync(file, await gitShowFile(repoRoot, tag, relative, signal));
        }
      }
      const schema = spawnSync(process.execPath, [path.join(schemaProjection || repoRoot, "tools/generate-settings-authority-schema.js"), "--check"],
        { encoding: "utf8", timeout: 30_000, windowsHide: true });
      if (schema.error || schema.status !== 0) throw new Error("Settings contract: " + (schema.error?.message || schema.stdout + schema.stderr));
      const checked = spawnSync(process.env.CF7_DOTNET_EXE || "dotnet", ["run",
        path.join(repoRoot, "tools/assert-settings-compat.cs"), "--", repoRoot, resolvedOutputDir, resolvedOutputDir,
        ...(isGitTag && tag ? [tag] : [])],
        { encoding: "utf8", cwd: repoRoot, timeout: 180_000, windowsHide: true, maxBuffer: 2 * 1024 * 1024 });
      if (checked.error || checked.status !== 0) throw new Error("Settings artifact compatibility: " + (checked.error?.message || checked.stdout + checked.stderr));
    } catch (error) {
      errors.push({path: resolvedOutputDir, error: error instanceof Error ? error.message : String(error)});
    } finally {
      if (schemaProjection) fs.rmSync(schemaProjection, {recursive: true, force: true});
    }
  }

  if (!cancelled && errors.length === 0) {
    try { await verifyCleanInputs(cleanInputs, repoRoot, signal); }
    catch (error) {
      errors.push({ path: repoRoot, error: error instanceof Error ? error.message : String(error) });
    }
  }

  return {
    mode: dryRun ? "dry-run" : "execute",
    cancelled,
    totalFiles: filterResult.included.length,
    copiedFiles,
    totalSize,
    layers,
    outputDir: resolvedOutputDir,
    duration: Date.now() - startTime,
    errors
  };
}

function gitShowFile(repoRoot: string, tag: string, filePath: string, signal?: AbortSignal): Promise<Buffer> {
  validateGitRef(tag);
  validateGitPath(filePath);
  return new Promise((resolve, reject) => {
    const child = execFile(
      "git",
      ["show", `${tag}:${filePath}`],
      { cwd: repoRoot, maxBuffer: 50 * 1024 * 1024, encoding: "buffer" as unknown as string, signal, timeout: 60_000 },
      (error, stdout) => {
        if (error) {
          if (signal?.aborted) {
            resolve(Buffer.alloc(0));
            return;
          }
          reject(new Error(`git show failed for ${filePath}: ${error.message}`));
          return;
        }
        resolve(stdout as unknown as Buffer);
      }
    );

    if (signal) {
      const onAbort = () => child.kill();
      signal.addEventListener("abort", onAbort, { once: true });
    }
  });
}

function emitPackProgress(
  onProgress: PackerOptions["onProgress"],
  label: string,
  startedAtMs: number,
  current: number,
  total: number,
  path: string,
  getLastEmitAt: () => number,
  setLastEmitAt: (value: number) => void
): void {
  if (!onProgress) return;

  const now = Date.now();
  const shouldEmit = current === total || current === 1 || now - getLastEmitAt() >= 80;
  if (!shouldEmit) return;

  setLastEmitAt(now);
  onProgress({
    phase: "pack",
    current,
    total,
    path,
    label,
    detail: path,
    etaMs: estimateEtaMs(startedAtMs, current, total)
  });
}
