import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import type { FilterResult, PackConfig } from "./types.js";
import { filterFiles } from "./filter.js";
import { getWorktreeBlobHashes } from "./content-hash.js";
import { validateGitRef } from "./git-utils.js";

function git(repoRoot: string, args: string[]): string {
  return execFileSync("git", args, { cwd: repoRoot, encoding: "utf8", timeout: 60_000,
    maxBuffer: 50 * 1024 * 1024, windowsHide: true });
}

/** Resolve a moving tag/branch once; all pack-time blob reads use this commit. */
export function freezeGitSource(config: PackConfig): PackConfig {
  if (config.source.mode !== "git-tag") return config;
  const ref = config.source.tag ?? "";
  validateGitRef(ref);
  const commit = git(config.source.repoRoot, ["rev-parse", "--verify", `${ref}^{commit}`]).trim();
  return { ...config, source: { ...config.source, tag: commit } };
}

/** Windows player paths are case-insensitive and the Host is not longPathAware. */
export function validateReleasePaths(paths: string[], outputDir: string, windows = process.platform === "win32"): void {
  const seen = new Set<string>();
  for (const relative of paths) {
    const parts = relative.split("/");
    if (!relative || relative.includes("\\") || parts.some(part => !part || part === "." || part === ".." ||
        /[<>:"|?*\x00-\x1f]/.test(part) || /[. ]$/.test(part) ||
        /^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(part))) {
      throw new Error(`发行路径不能在 Windows 安全表示: ${relative}`);
    }
    const key = relative.toLowerCase();
    if (seen.has(key)) throw new Error(`发行路径重复或大小写冲突: ${relative}`);
    seen.add(key);
    // Do not impose a guessed Steam prefix on Linux. The installer checks its
    // real destination and backup paths before the first transaction write.
    if (windows && path.win32.resolve(outputDir, relative).length >= 260) {
      throw new Error(`发行输出路径达到 MAX_PATH，请使用短输出根: ${relative}`);
    }
  }
  // A file cannot also be an ancestor directory (including case aliases).
  for (const relative of paths) {
    const parts = relative.toLowerCase().split("/");
    for (let i = 1; i < parts.length; i++) {
      if (seen.has(parts.slice(0, i).join("/"))) throw new Error(`发行文件/目录冲突: ${relative}`);
    }
  }
}

export interface CleanInputSnapshot {
  head: string;
  hashes: Map<string, string>;
  rawHashes: Map<string, string>;
}

export function rawHash(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

// The synchronous scanner reuses one bounded buffer even for large video/SWF
// assets; it never retains a whole media file merely to compare its identity.
const hashBuffer = Buffer.allocUnsafe(1024 * 1024);
export function rawFileHash(file: string): string {
  const fd = fs.openSync(file, "r");
  const hash = createHash("sha256");
  try {
    let read: number;
    while ((read = fs.readSync(fd, hashBuffer, 0, hashBuffer.length, null)) > 0) hash.update(hashBuffer.subarray(0, read));
    return hash.digest("hex");
  } finally { fs.closeSync(fd); }
}

function regularSourceFile(repoRoot: string, relative: string): string {
  let current = path.resolve(repoRoot);
  if (fs.lstatSync(current).isSymbolicLink()) throw new Error(`发行输入根不能是链接: ${repoRoot}`);
  for (const component of relative.split("/")) {
    current = path.join(current, component);
    const stat = fs.lstatSync(current);
    if (stat.isSymbolicLink()) throw new Error(`发行输入不能经过链接: ${relative}`);
  }
  if (!fs.statSync(current).isFile()) throw new Error(`发行输入不是普通文件: ${relative}`);
  return current;
}

/** Strictness applies only to selected input bytes, not unrelated developers' work. */
export async function snapshotCleanInputs(filtered: FilterResult, config: PackConfig,
  regenerated: ReadonlySet<string>, signal?: AbortSignal): Promise<CleanInputSnapshot | undefined> {
  if (!config.source.requireClean || config.source.mode !== "worktree") return undefined;
  const repoRoot = config.source.repoRoot;
  const head = git(repoRoot, ["rev-parse", "--verify", "HEAD"]).trim();
  const tree = new Map<string, { mode: string; hash: string }>();
  for (const entry of git(repoRoot, ["ls-tree", "-rz", head]).split("\0")) {
    if (!entry) continue;
    const tab = entry.indexOf("\t");
    const [mode, kind, hash] = entry.slice(0, tab).split(" ");
    if (kind === "blob" && mode && hash) tree.set(entry.slice(tab + 1), { mode, hash });
  }
  const selected = new Set(filtered.included.map(entry => entry.path));
  const missing = filterFiles([...tree.keys()], config).included.filter(entry => !selected.has(entry.path));
  if (missing.length) throw new Error(`发行选择漏掉 HEAD 输入（共 ${missing.length} 项，最多列 20 项）: ${missing.slice(0, 20).map(entry => entry.path).join(", ")}`);
  const hashes = new Map<string, string>();
  const rawHashes = new Map<string, string>();
  for (const relative of selected) {
    if (regenerated.has(relative)) continue; // never read; rebuilt from copied inputs
    const entry = tree.get(relative);
    if (!entry) throw new Error(`发行输入未提交或被忽略，先审阅/提交或明确排除: ${relative}`);
    if (!/^100(?:644|755)$/.test(entry.mode)) throw new Error(`发行输入不是 Git 普通文件: ${relative}`);
    let source: string;
    try { source = regularSourceFile(repoRoot, relative); }
    catch (error) { throw new Error(`发行输入缺失或不安全: ${relative}: ${String(error)}`); }
    hashes.set(relative, entry.hash);
    rawHashes.set(relative, rawFileHash(source));
  }
  // hash-object honors the repository's checkout EOL attributes and does not
  // trust assume-unchanged/stat caches. Byte-bound schema checks remain separate.
  const actual = await getWorktreeBlobHashes(repoRoot, [...hashes.keys()], signal);
  for (const [relative, expected] of hashes) {
    if (actual.get(relative) !== expected) throw new Error(`发行输入与冻结 HEAD 不一致: ${relative}`);
  }
  return { head, hashes, rawHashes };
}

export async function verifyCleanInputs(snapshot: CleanInputSnapshot | undefined, repoRoot: string,
  signal?: AbortSignal): Promise<void> {
  if (!snapshot) return;
  if (git(repoRoot, ["rev-parse", "--verify", "HEAD"]).trim() !== snapshot.head) {
    throw new Error("发行期间 HEAD 发生变化，请从新的明确基线重试");
  }
  const actual = await getWorktreeBlobHashes(repoRoot, [...snapshot.hashes.keys()], signal);
  for (const [relative, expected] of snapshot.hashes) {
    const source = regularSourceFile(repoRoot, relative);
    if (actual.get(relative) !== expected || rawFileHash(source) !== snapshot.rawHashes.get(relative)) {
      throw new Error(`发行期间输入发生变化: ${relative}`);
    }
  }
  // The async hash pass can overlap a commit even when all selected bytes stay
  // unchanged. Bind completion to the same HEAD, not only entry to this gate.
  if (git(repoRoot, ["rev-parse", "--verify", "HEAD"]).trim() !== snapshot.head) {
    throw new Error("发行期间 HEAD 发生变化，请从新的明确基线重试");
  }
}
